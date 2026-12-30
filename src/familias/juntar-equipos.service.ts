import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import type { SesionActiva } from '../api/sesiones.service';
import { cuandoEscribir } from '../comunidad/avisos-texto';
import { CacheRapidaService } from '../core/cache/cache-rapida.service';
import { clavePlantillaActiva } from '../core/cache/claves-cache';
import { DbService, type EjecutorDb } from '../db/db.service';
import {
  equipos,
  equiposFamilia,
  eventos,
  eventosRepetidos,
  eventosSumados,
  familiasEquipo,
  jugadores,
  pagosFamilia,
  partidos,
  partidoTiempos,
  partidoTitulares,
  planesNino,
  referidosFamilia,
  usuarios,
} from '../db/schema';
import { EventosService } from '../eventos/eventos.service';
import { type Anotado, buscarRepetido } from '../eventos/repetidos';
import { JugadoresService } from '../jugadores/jugadores.service';
import { copiarDatosRachaPersona } from './racha-datos';
import { normalizarNombre } from '../ninos/duplicados';
import { hoyLocal } from '../partidos/fechas';
import { PartidosService } from '../partidos/partidos.service';
import { AccesoFamiliasService, sinSuNombre } from './acceso-familias.service';
import { AvisosFamiliasService } from './avisos-familias.service';
import { MAX_NINOS } from './familias.service';
import { mismoRival } from './rival';

interface Pareja {
  suyo: string;
  nuestro?: string | null;
}

type FilaPartido = typeof partidos.$inferSelect;
type FilaEvento = typeof eventos.$inferSelect;

/** Lo que dice cómo va el partido. Los marcadores los suma la base con cada gol. */
const estadoDe = (p: FilaPartido) => ({
  modoCarga: p.modoCarga,
  estado: p.estado,
  tiempoActual: p.tiempoActual,
  tiempoEstado: p.tiempoEstado,
  tiempoIniciadoEn: p.tiempoIniciadoEn,
  marcadorPropioConfirmado: p.marcadorPropioConfirmado,
  marcadorRivalConfirmado: p.marcadorRivalConfirmado,
  iniciadoPor: p.iniciadoPor,
  cerradoEn: p.cerradoEn,
  cerradoPor: p.cerradoPor,
  reabiertoEn: p.reabiertoEn,
});

/**
 * Dos papás crearon el mismo equipo por aparte. El dueño de este dice qué niño y qué
 * partido son el mismo, y lo que le falta se copia. El otro queda idéntico, para mirar.
 */
@Injectable()
export class JuntarEquiposService {
  constructor(
    private readonly db: DbService,
    private readonly acceso: AccesoFamiliasService,
    private readonly avisos: AvisosFamiliasService,
    private readonly jugadores: JugadoresService,
    private readonly partidos: PartidosService,
    private readonly eventos: EventosService,
    private readonly cache: CacheRapidaService,
  ) {}

  /** «¿Es el mismo?»: las parejas que Yako cree, para que el dueño las revise. */
  async propuesta(sesion: SesionActiva, equipoId: string, solicitudId: string) {
    await this.acceso.exigir(sesion, equipoId, { dueno: true, escritura: true });
    const { traeId, solicitud } = await this.solicitudDe(this.db.db, equipoId, solicitudId);
    const [[otro], suyos, nuestros, ocultosSuyos, ocultos, partidosSuyos, partidosNuestros] =
      await Promise.all([
        this.db.db
          .select({ nombre: equipos.nombre, familia: usuarios.nombre })
          .from(equiposFamilia)
          .innerJoin(equipos, eq(equipos.id, equiposFamilia.equipoId))
          .innerJoin(usuarios, eq(usuarios.id, equiposFamilia.duenoId))
          .where(eq(equiposFamilia.equipoId, traeId)),
        this.jugadores.listar(traeId),
        this.jugadores.listar(equipoId),
        this.acceso.sinNombre(traeId),
        this.acceso.sinNombre(equipoId),
        this.partidosDe(this.db.db, traeId),
        this.partidosDe(this.db.db, equipoId),
      ]);
    const suHijo = await this.hijosEn(traeId, solicitud.usuarioId);
    const libres = new Set(nuestros.map((n) => n.id));
    const tomar = (id: string | undefined) => (id && libres.delete(id) ? id : null);
    const nombreIgual = (a: string, b: string) => {
      const [x, y] = [normalizarNombre(a), normalizarNombre(b)];
      return x === y || x.split(' ')[0] === y.split(' ')[0];
    };
    // Primero los más seguros: su propio hijo, luego nombre y número, luego solo nombre.
    const pareja = new Map<string, string>();
    const reglas: ((s: (typeof suyos)[number], n: (typeof nuestros)[number]) => boolean)[] = [
      (s, n) => suHijo.has(s.id) && suHijo.size === 1 && n.id === solicitud.jugadorId,
      (s, n) => s.dorsal !== null && s.dorsal === n.dorsal && nombreIgual(s.nombre, n.nombre),
      (s, n) => normalizarNombre(s.nombre) === normalizarNombre(n.nombre),
      (s, n) => nombreIgual(s.nombre, n.nombre),
    ];
    for (const regla of reglas) {
      for (const s of suyos) {
        if (pareja.has(s.id)) continue;
        const iguales = nuestros.filter((n) => libres.has(n.id) && regla(s, n));
        const id = iguales.length === 1 ? tomar(iguales[0].id) : null;
        if (id) pareja.set(s.id, id);
      }
    }
    const ver =
      (tapados: ReadonlySet<string>) =>
      (j: { id: string; nombre: string; dorsal: number | null }) => ({
        id: j.id,
        nombre: tapados.has(j.id) ? sinSuNombre(j.dorsal) : j.nombre,
        dorsal: j.dorsal,
      });
    const usados = new Set<string>();

    return {
      equipo: otro.nombre,
      familia: otro.familia,
      ninos: suyos.map((s) => ({
        suyo: ver(ocultosSuyos)(s),
        nuestro: pareja.get(s.id) ?? null,
      })),
      nuestrosNinos: nuestros.map(ver(ocultos)),
      partidos: partidosSuyos.map((p) => {
        const igual = partidosNuestros.find(
          (n) => !usados.has(n.id) && n.fecha === p.fecha && mismoRival(n.rival, p.rival),
        );
        if (igual) usados.add(igual.id);

        return { suyo: verPartido(p), nuestro: igual?.id ?? null };
      }),
      nuestrosPartidos: partidosNuestros.map(verPartido),
    };
  }

  /** «No son el mismo equipo»: cada uno sigue por su lado. */
  async distintos(sesion: SesionActiva, equipoId: string, solicitudId: string): Promise<void> {
    await this.acceso.exigir(sesion, equipoId, { dueno: true });
    await this.solicitudDe(this.db.db, equipoId, solicitudId);
    await this.db.db
      .update(familiasEquipo)
      .set({ traeEquipoId: null })
      .where(eq(familiasEquipo.id, solicitudId));
  }

  async juntar(
    sesion: SesionActiva,
    equipoId: string,
    solicitudId: string,
    parejas: { ninos: readonly Pareja[]; partidos: readonly Pareja[] },
    ahora = new Date(),
  ): Promise<void> {
    await this.acceso.exigir(sesion, equipoId, { dueno: true, escritura: true });
    const tocados = await this.db.db.transaction(async (tx) => {
      const { traeId } = await this.solicitudDe(tx, equipoId, solicitudId);
      // Siempre en el mismo orden, por si los dos dueños lo tocan a la vez.
      const filas = await tx
        .select({ id: equiposFamilia.equipoId, unidoA: equiposFamilia.unidoA })
        .from(equiposFamilia)
        .where(inArray(equiposFamilia.equipoId, [equipoId, traeId]))
        .orderBy(asc(equiposFamilia.equipoId))
        .for('update');
      if (filas.some((f) => f.unidoA)) throw new ConflictException('Esos equipos ya se juntaron');

      const suyos = await tx.select().from(jugadores).where(eq(jugadores.equipoId, traeId));
      const nuestros = await this.jugadores.listar(equipoId);
      const ninos = await this.juntarNinos(tx, equipoId, traeId, {
        suyos,
        nuestros: new Set(nuestros.map((n) => n.id)),
        parejas: comprobar(parejas.ninos, suyos, nuestros),
      });
      const [partidosSuyos, partidosNuestros] = await Promise.all([
        this.partidosDe(tx, traeId, true),
        this.partidosDe(tx, equipoId, true),
      ]);
      if ([...partidosSuyos, ...partidosNuestros].some(seEstaJugando)) {
        throw new ConflictException('Hay un partido en juego. Júntalos cuando termine.');
      }
      const pares = comprobar(parejas.partidos, partidosSuyos, partidosNuestros);
      const cambiados: string[] = [];
      for (const suyo of partidosSuyos) {
        const nuestro = partidosNuestros.find((p) => p.id === pares.get(suyo.id));
        cambiados.push(await this.juntarPartido(tx, equipoId, suyo, nuestro, ninos, sesion));
      }
      await this.traerFamilias(tx, equipoId, traeId, ninos, ahora);
      await tx
        .update(equiposFamilia)
        .set({ unidoA: equipoId, ninosUnidos: Object.fromEntries(ninos) })
        .where(eq(equiposFamilia.equipoId, traeId));
      await tx
        .update(familiasEquipo)
        .set({ traeEquipoId: null })
        .where(eq(familiasEquipo.traeEquipoId, traeId));

      return cambiados;
    });
    await this.cache.invalidar(clavePlantillaActiva(equipoId));
    for (const id of tocados) await this.eventos.olvidarCache(id);
    this.avisos.enviarYa();
  }

  // --- Niños ------------------------------------------------------------

  /** De cada niño del otro equipo a su ficha en este. No se toca la que ya estaba. */
  private async juntarNinos(
    tx: EjecutorDb,
    equipoId: string,
    traeId: string,
    {
      suyos,
      nuestros,
      parejas,
    }: {
      suyos: readonly (typeof jugadores.$inferSelect)[];
      nuestros: ReadonlySet<string>;
      parejas: ReadonlyMap<string, string>;
    },
  ): Promise<Map<string, string>> {
    const conEventos = new Set(
      (
        await tx
          .selectDistinct({ id: eventos.jugadorId })
          .from(eventos)
          .innerJoin(partidos, eq(partidos.id, eventos.partidoId))
          .where(and(eq(partidos.equipoId, traeId), isNotNull(eventos.jugadorId)))
      ).map((f) => f.id),
    );
    const activos = suyos.filter((s) => s.activo && !parejas.has(s.id));
    if (nuestros.size + activos.length > MAX_NINOS) {
      throw new ConflictException(`Un equipo tiene hasta ${MAX_NINOS} niños`);
    }
    const ocultos = await this.acceso.sinNombre(traeId);
    const usados = new Set(
      (
        await tx
          .select({ dorsal: jugadores.dorsal })
          .from(jugadores)
          .where(and(eq(jugadores.equipoId, equipoId), eq(jugadores.activo, true)))
      ).map((f) => f.dorsal),
    );
    const mapa = new Map(parejas);
    for (const s of suyos) {
      if (mapa.has(s.id)) continue;
      // Los que ya habían salido solo vienen si jugaron.
      if (!s.activo && !conEventos.has(s.id)) continue;
      const dorsal = s.dorsal !== null && !usados.has(s.dorsal) ? s.dorsal : null;
      const nuevo = await this.jugadores.crear(
        equipoId,
        // Su familia no dejó mostrarlo: el nombre llega cuando entre a este equipo.
        ocultos.has(s.id) ? sinSuNombre(s.dorsal) : s.nombre,
        s.activo ? (dorsal ?? undefined) : undefined,
        undefined,
        tx,
      );
      if (s.activo) usados.add(dorsal);
      if (!s.activo || s.posicion) {
        await tx
          .update(jugadores)
          .set({ activo: s.activo, posicion: s.posicion })
          .where(eq(jugadores.id, nuevo.id));
      }
      mapa.set(s.id, nuevo.id);
    }
    await this.pasarPlanes(tx, suyos, mapa);

    return mapa;
  }

  /** Los días gratis son una vez por niño, también al cambiar de equipo. */
  private async pasarPlanes(
    tx: EjecutorDb,
    suyos: readonly (typeof jugadores.$inferSelect)[],
    mapa: ReadonlyMap<string, string>,
  ): Promise<void> {
    if (mapa.size === 0) return;
    const nuevas = new Map(
      (
        await tx
          .select({ id: jugadores.id, personaId: jugadores.personaId })
          .from(jugadores)
          .where(inArray(jugadores.id, [...mapa.values()]))
      ).map((f) => [f.id, f.personaId]),
    );
    for (const s of suyos) {
      const personaId = nuevas.get(mapa.get(s.id) ?? '');
      if (!s.personaId || !personaId || s.personaId === personaId) continue;
      const [[origen], [destino]] = await Promise.all([
        tx.select().from(planesNino).where(eq(planesNino.personaId, s.personaId)).limit(1),
        tx.select().from(planesNino).where(eq(planesNino.personaId, personaId)).limit(1),
      ]);
      if (origen) {
        if (!destino) {
          await tx
            .insert(planesNino)
            .values({ ...origen, personaId })
            .onConflictDoNothing();
        } else {
          // Conservar el mejor plan pagado y la mayor vigencia sin perder lo ya pagado.
          const peso = (p: string) => (p === 'equipo' ? 2 : p === 'jugador' ? 1 : 0);
          const mejorPlan = peso(origen.plan) > peso(destino.plan) ? origen.plan : destino.plan;
          const mejorVigencia =
            origen.vigenteHasta &&
            (!destino.vigenteHasta || origen.vigenteHasta > destino.vigenteHasta)
              ? origen.vigenteHasta
              : destino.vigenteHasta;
          await tx
            .update(planesNino)
            .set({
              plan: mejorPlan,
              vigenteHasta: mejorVigencia,
              periodo: origen.periodo ?? destino.periodo,
              primerPartidoGratisId: destino.primerPartidoGratisId ?? origen.primerPartidoGratisId,
              mesesReferidosAcumulados:
                destino.mesesReferidosAcumulados + origen.mesesReferidosAcumulados,
            })
            .where(eq(planesNino.personaId, personaId));
        }
      }

      // Trasladar historial de pagos y referido a la persona que queda.
      await tx
        .update(pagosFamilia)
        .set({ personaId })
        .where(eq(pagosFamilia.personaId, s.personaId));
      const [refDestino] = await tx
        .select({ id: referidosFamilia.id })
        .from(referidosFamilia)
        .where(eq(referidosFamilia.referidoPersonaId, personaId))
        .limit(1);
      if (!refDestino) {
        await tx
          .update(referidosFamilia)
          .set({ referidoPersonaId: personaId })
          .where(eq(referidosFamilia.referidoPersonaId, s.personaId));
      }
      await copiarDatosRachaPersona(tx, s.personaId, personaId);
    }
  }

  /**
   * Las demás familias del otro equipo piden entrar a este, con el niño ya escogido.
   * También las que allá seguían esperando: ese equipo ya no puede responderles.
   */
  private async traerFamilias(
    tx: EjecutorDb,
    equipoId: string,
    traeId: string,
    ninos: ReadonlyMap<string, string>,
    ahora: Date,
  ): Promise<void> {
    const [suyas, aqui] = await Promise.all([
      tx
        .select({ familia: familiasEquipo, nino: jugadores })
        .from(familiasEquipo)
        .leftJoin(jugadores, eq(jugadores.id, familiasEquipo.jugadorId))
        .where(
          and(
            eq(familiasEquipo.equipoId, traeId),
            inArray(familiasEquipo.estado, ['pendiente', 'confirmada']),
          ),
        ),
      tx
        .select()
        .from(familiasEquipo)
        .where(
          and(
            eq(familiasEquipo.equipoId, equipoId),
            inArray(familiasEquipo.estado, ['pendiente', 'confirmada']),
          ),
        ),
    ]);
    const nuevas = suyas.flatMap(({ familia: f, nino }) => {
      const jugadorId = (nino && ninos.get(nino.id)) ?? null;
      const espera = f.estado === 'pendiente';
      const yaEsta = aqui.some(
        (a) =>
          a.usuarioId === f.usuarioId &&
          (jugadorId ? a.jugadorId === jugadorId : a.ninoNombre === f.ninoNombre),
      );

      return (!jugadorId && !espera) || yaEsta
        ? []
        : [
            {
              equipoId,
              usuarioId: f.usuarioId,
              jugadorId,
              plan: f.plan,
              celular: f.celular,
              celularVerificado: f.celularVerificado,
              // Si no lo deja mostrar, el dueño ve «El 7» hasta que su familia cambie de idea.
              ninoNombre: espera || !nino ? f.ninoNombre : nino.nombre,
              dorsal: espera || !nino ? f.dorsal : nino.dorsal,
              posicion: espera || !nino ? f.posicion : nino.posicion,
              mostrarAlEquipo: f.mostrarAlEquipo,
              versionTerminos: f.versionTerminos,
              creadaEn: ahora,
              avisarDesde: cuandoEscribir(ahora),
            },
          ];
    });
    if (nuevas.length > 0) await tx.insert(familiasEquipo).values(nuevas);
    await tx
      .update(familiasEquipo)
      .set({ estado: 'cancelada', avisarDesde: null, decididaEn: ahora })
      .where(and(eq(familiasEquipo.equipoId, traeId), eq(familiasEquipo.estado, 'pendiente')));
  }

  // --- Partidos ---------------------------------------------------------

  private async juntarPartido(
    tx: EjecutorDb,
    equipoId: string,
    suyo: FilaPartido,
    nuestro: FilaPartido | undefined,
    ninos: ReadonlyMap<string, string>,
    sesion: SesionActiva,
  ): Promise<string> {
    if (nuestro && (!suyo.modoCarga || nuestro.modoCarga)) {
      if (suyo.modoCarga) await this.sumarJugadas(tx, suyo, nuestro, ninos, sesion.usuarioId);
      return nuestro.id;
    }
    const id =
      nuestro?.id ??
      (
        await tx
          .insert(partidos)
          .values({
            equipoId,
            rival: suyo.rival,
            fecha: suyo.fecha,
            cantidadTiempos: suyo.cantidadTiempos,
            minutosPorTiempo: suyo.minutosPorTiempo,
            creadoPor: suyo.creadoPor,
            creadoEn: suyo.creadoEn,
          })
          .returning({ id: partidos.id })
      )[0].id;
    await tx.update(partidos).set(estadoDe(suyo)).where(eq(partidos.id, id));
    const [tiempos, lista] = await Promise.all([
      tx.select().from(partidoTiempos).where(eq(partidoTiempos.partidoId, suyo.id)),
      tx
        .select()
        .from(eventos)
        .where(eq(eventos.partidoId, suyo.id))
        .orderBy(asc(eventos.creadoEn)),
    ]);
    if (tiempos.length > 0) {
      await tx
        .insert(partidoTiempos)
        .values(tiempos.map((t) => ({ ...t, id: randomUUID(), partidoId: id })));
    }
    await this.copiarTitulares(tx, suyo.id, id, ninos);
    const mapa = new Map<string, string>();
    for (const e of lista) mapa.set(e.id, await this.copiarEvento(tx, e, id, ninos));
    await this.copiarLazos(tx, mapa);

    return id;
  }

  /**
   * Los dos tenían el partido empezado. Las jugadas que vieron ambos se quedan en una,
   * con la misma regla de quien anota sin señal; las demás entran con su autor y su hora.
   */
  private async sumarJugadas(
    tx: EjecutorDb,
    suyo: FilaPartido,
    nuestro: FilaPartido,
    ninos: ReadonlyMap<string, string>,
    usuarioId: string,
  ): Promise<void> {
    const antes = await this.partidos.obtener(nuestro.id, tx);
    if (!antes) return;
    await this.copiarTitulares(tx, suyo.id, nuestro.id, ninos);
    const [suyos, sinPareja] = await Promise.all([
      tx
        .select()
        .from(eventos)
        .where(eq(eventos.partidoId, suyo.id))
        .orderBy(asc(eventos.creadoEn)),
      tx
        .select()
        .from(eventos)
        .where(and(eq(eventos.partidoId, nuestro.id), isNull(eventos.eliminadoEn))),
    ]);
    let libres: Anotado[] = sinPareja;
    const sinReloj = suyo.modoCarga !== 'en_vivo' || nuestro.modoCarga !== 'en_vivo';
    const mapa = new Map<string, string>();
    for (const e of suyos) {
      const traducido = { ...e, jugadorId: e.jugadorId && (ninos.get(e.jugadorId) ?? null) };
      const igual = e.eliminadoEn
        ? null
        : buscarRepetido(traducido, libres, { sinReloj, conDudas: true });
      if (igual) libres = libres.filter((l) => l.id !== igual.id);
      const id = await this.copiarEvento(tx, e, nuestro.id, ninos, igual ? usuarioId : undefined);
      mapa.set(e.id, id);
      if (!igual) continue;
      await tx
        .insert(eventosRepetidos)
        .values({ eventoId: id, repetidoDe: igual.id, estado: igual.como });
      if (igual.como === 'unido') {
        await this.eventos.completarAutor(tx, igual.id, id);
        // Lo que ya estaba unido o sumado a este apunta ahora al que cuenta.
        mapa.set(e.id, igual.id);
      }
    }
    await this.copiarLazos(tx, mapa);
    if (antes.estado === 'cerrado') await this.eventos.ajustarConfirmado(tx, antes);
  }

  private async copiarTitulares(
    tx: EjecutorDb,
    deId: string,
    aId: string,
    ninos: ReadonlyMap<string, string>,
  ): Promise<void> {
    const filas = await tx
      .select()
      .from(partidoTitulares)
      .where(eq(partidoTitulares.partidoId, deId));
    const copias = filas.flatMap((f) => {
      const jugadorId = ninos.get(f.jugadorId);

      return jugadorId ? [{ ...f, id: randomUUID(), partidoId: aId, jugadorId }] : [];
    });
    if (copias.length > 0) await tx.insert(partidoTitulares).values(copias).onConflictDoNothing();
  }

  /** `noCuenta`: lo tapa el que ya estaba, y queda guardado quién lo juntó. */
  private async copiarEvento(
    tx: EjecutorDb,
    e: FilaEvento,
    partidoId: string,
    ninos: ReadonlyMap<string, string>,
    noCuenta?: string,
  ): Promise<string> {
    const id = randomUUID();
    await tx.insert(eventos).values({
      ...e,
      id,
      partidoId,
      jugadorId: e.jugadorId && (ninos.get(e.jugadorId) ?? null),
      jugadorEntraId: e.jugadorEntraId && (ninos.get(e.jugadorEntraId) ?? null),
      ...(noCuenta ? { eliminadoEn: new Date(), eliminadoPor: noCuenta } : {}),
    });

    return id;
  }

  /** Quién más vio cada jugada: los repetidos y los «Sumar». */
  private async copiarLazos(tx: EjecutorDb, mapa: ReadonlyMap<string, string>): Promise<void> {
    if (mapa.size === 0) return;
    const ids = [...mapa.keys()];
    const [repetidos, sumados] = await Promise.all([
      tx.select().from(eventosRepetidos).where(inArray(eventosRepetidos.eventoId, ids)),
      tx.select().from(eventosSumados).where(inArray(eventosSumados.eventoId, ids)),
    ]);
    const nuevosRepetidos = repetidos.flatMap((r) => {
      const [eventoId, repetidoDe] = [mapa.get(r.eventoId), mapa.get(r.repetidoDe)];

      return eventoId && repetidoDe && eventoId !== repetidoDe
        ? [{ ...r, eventoId, repetidoDe }]
        : [];
    });
    const nuevosSumados = sumados.flatMap((s) => {
      const eventoId = mapa.get(s.eventoId);

      return eventoId ? [{ ...s, eventoId }] : [];
    });
    if (nuevosRepetidos.length > 0) {
      await tx.insert(eventosRepetidos).values(nuevosRepetidos).onConflictDoNothing();
    }
    if (nuevosSumados.length > 0) {
      await tx.insert(eventosSumados).values(nuevosSumados).onConflictDoNothing();
    }
  }

  // --- Comunes ----------------------------------------------------------

  private async solicitudDe(ejecutor: EjecutorDb, equipoId: string, solicitudId: string) {
    const [solicitud] = await ejecutor
      .select()
      .from(familiasEquipo)
      .where(
        and(
          eq(familiasEquipo.id, solicitudId),
          eq(familiasEquipo.equipoId, equipoId),
          eq(familiasEquipo.estado, 'confirmada'),
        ),
      );
    if (!solicitud?.traeEquipoId) {
      throw new NotFoundException('Ya no hay otro equipo para juntar con este');
    }

    return { solicitud, traeId: solicitud.traeEquipoId };
  }

  private async hijosEn(equipoId: string, usuarioId: string): Promise<Set<string>> {
    const permiso = await this.acceso.permisoDe(usuarioId, equipoId);

    return new Set(permiso?.hijos);
  }

  private partidosDe(ejecutor: EjecutorDb, equipoId: string, bloquear = false) {
    const consulta = ejecutor
      .select()
      .from(partidos)
      .where(eq(partidos.equipoId, equipoId))
      .orderBy(asc(partidos.fecha), asc(partidos.creadoEn), asc(partidos.id));

    return bloquear ? consulta.for('update') : consulta;
  }
}

/** Uno que quedó sin cerrar hace días no se está jugando. */
const seEstaJugando = (p: FilaPartido): boolean =>
  p.modoCarga === 'en_vivo' && p.estado !== 'cerrado' && p.fecha === hoyLocal();

const verPartido = (p: FilaPartido) => ({
  id: p.id,
  rival: p.rival,
  fecha: p.fecha,
  marcador: p.modoCarga
    ? {
        propio: p.marcadorPropioConfirmado ?? p.marcadorPropio,
        rival: p.marcadorRivalConfirmado ?? p.marcadorRival,
      }
    : null,
});

/** Que cada pareja exista en su equipo y no se use dos veces. */
function comprobar(
  parejas: readonly Pareja[],
  suyos: readonly { id: string }[],
  nuestros: readonly { id: string }[],
): Map<string, string> {
  const [deEllos, deAqui] = [suyos, nuestros].map((l) => new Set(l.map((x) => x.id)));
  const mapa = new Map<string, string>();
  for (const { suyo, nuestro } of parejas) {
    if (!nuestro) continue;
    if (!deEllos.has(suyo) || mapa.has(suyo) || !deAqui.delete(nuestro)) {
      throw new BadRequestException('Revisa las parejas: hay una repetida o que ya no está');
    }
    mapa.set(suyo, nuestro);
  }

  return mapa;
}
