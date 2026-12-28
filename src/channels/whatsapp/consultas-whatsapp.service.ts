import { Injectable } from '@nestjs/common';
import { nombreDePila } from '../../api/acudiente-invitacion';
import { FamiliaService, type NinoConFichas } from '../../api/familia.service';
import { PartidosPanelService } from '../../api/partidos-panel.service';
import { TypedConfigService } from '../../config/config.service';
import { leerTexto } from '../../conversacion/flow.types';
import { SesionStore } from '../../conversacion/sesion.store';
import { AgenteService, type IntercambioIa } from '../../ia/agente.service';
import { temporadaActual } from '../../estadisticas/estadisticas.service';
import { hoyLocal } from '../../partidos/fechas';
import { textos as cobros } from '../../textos/cobros';
import { textos } from '../../textos/whatsapp';
import type { Boton, RespuestaBot } from '../channel.types';
import { ID_SIN_ANUNCIOS } from './anuncio-plantilla';
import { AvisosWhatsappService, ID_VER_MAS } from './avisos-whatsapp.service';
import {
  type Consulta,
  esBaja,
  esBajaAnuncios,
  esCortesia,
  esSaludo,
  consultaDeTexto,
  ID_CONSULTA,
  mencionados,
  pideAvisos,
} from './consultas-texto';
import type { MensajeWhatsAppEntrante } from './whatsapp.mapper';
import {
  MAX_BOTONES_RESPUESTA,
  MAX_CARACTERES_CUERPO,
  MAX_CARACTERES_ROTULO_BOTON,
  MAX_CARACTERES_TEXTO,
  MAX_CARACTERES_TITULO_FILA,
} from './whatsapp.render';

const FLUJO = 'consultas-whatsapp';
const ID = {
  menu: 'wa:menu',
  consulta: ID_CONSULTA,
  pregunta: 'wa:ia:',
  avisosSi: 'wa:avisos:si',
  avisosNo: 'wa:avisos:no',
  anunciosSi: 'wa:anuncios:si',
  anunciosNo: 'wa:anuncios:no',
} as const;
const MAX_LARGO_PREGUNTA = 600;

interface Familia {
  usuarioId: string;
  ninos: NinoConFichas[];
}

/** Un niño en un equipo: la IA mira un equipo a la vez. */
interface Ficha {
  jugadorId: string;
  equipoId: string;
  equipoNombre: string;
  nino: NinoConFichas;
}

/**
 * Lo que una familia ya conectada puede consultar por WhatsApp: próximo
 * partido, último resultado, pagos y preguntas a la IA sobre su hijo.
 *
 * Los niños se vuelven a buscar en cada mensaje: si la academia quitó al
 * acudiente, un botón viejo ya no muestra nada. Cada mensaje suyo tiene a lo
 * sumo una respuesta, que cabe en un solo envío.
 */
@Injectable()
export class ConsultasWhatsappService {
  constructor(
    private readonly familia: FamiliaService,
    private readonly partidos: PartidosPanelService,
    private readonly agente: AgenteService,
    private readonly sesiones: SesionStore,
    private readonly config: TypedConfigService,
    private readonly avisos: AvisosWhatsappService,
  ) {}

  /** `undefined` si no tiene niños: no hay nada que consultar. `null` = no hace falta contestar. */
  async atender(
    m: MensajeWhatsAppEntrante,
    usuarioId: string,
  ): Promise<RespuestaBot | null | undefined> {
    // Ya se apagaron al recibir el mensaje: aquí solo se confirma.
    if (!m.seleccionId && esBaja(m.texto ?? '')) return { texto: textos.avisosApagados() };
    if (m.seleccionId === ID.avisosSi || m.seleccionId === ID.avisosNo) {
      const acepta = m.seleccionId === ID.avisosSi;
      await this.avisos.responder(usuarioId, acepta, m.recibidoEn);
      if (!acepta) return { texto: textos.avisosApagados() };

      return this.conAnuncios(usuarioId, textos.avisosPrendidos());
    }
    // También se apagaron al recibirlo.
    if (m.seleccionId === ID_SIN_ANUNCIOS || (!m.seleccionId && esBajaAnuncios(m.texto ?? ''))) {
      return { texto: textos.anunciosApagados() };
    }
    if (m.seleccionId === ID.anunciosSi || m.seleccionId === ID.anunciosNo) {
      const quiere = m.seleccionId === ID.anunciosSi;
      await this.avisos.responderAnuncios(usuarioId, quiere, m.recibidoEn);
      return { texto: quiere ? textos.anunciosPrendidos() : textos.anunciosNo() };
    }

    const ninos = await this.familia.ninosDe(usuarioId);

    if (ninos.length === 0) return undefined;

    const familia = { usuarioId, ninos };

    if (m.seleccionId) return this.alTocar(m, m.seleccionId, familia);

    const texto = m.texto?.trim() ?? '';

    if (esCortesia(texto)) return null;
    if (!texto || esSaludo(texto)) return this.menu(familia);

    if (this.avisos.activo && pideAvisos(texto)) {
      return (await this.avisos.acepta(usuarioId))
        ? { texto: textos.yaTieneAvisos() }
        : this.pregunta(ninos);
    }

    const consulta = consultaDeTexto(texto);

    if (consulta) {
      const [unico, ...otros] = mencionados(texto, ninos);
      return this.consultar(consulta, otros.length === 0 ? unico : undefined, familia);
    }

    return this.agente.activo ? this.preguntar(m, texto, familia) : this.menu(familia);
  }

  /** Para quien se acaba de conectar; `null` si ya contestó. */
  async preguntaAvisos(
    usuarioId: string,
  ): Promise<Required<Pick<RespuestaBot, 'texto' | 'botones'>> | null> {
    if (!this.avisos.activo || (await this.avisos.acepta(usuarioId)) !== null) return null;
    const ninos = await this.familia.ninosDe(usuarioId);

    return ninos.length > 0 ? this.pregunta(ninos) : null;
  }

  /** Al aceptar los avisos se pregunta por la publicidad, una sola vez. */
  private async conAnuncios(usuarioId: string, texto: string): Promise<RespuestaBot> {
    if (!this.avisos.anunciosActivos || (await this.avisos.quiereAnuncios(usuarioId)) !== null) {
      return { texto };
    }
    const ninos = await this.familia.ninosDe(usuarioId);
    if (ninos.length === 0) return { texto };

    return {
      texto: `${texto}\n\n${textos.pedirAnuncios(ninos.map((n) => n.academiaNombre))}`,
      botones: [
        { id: ID.anunciosSi, texto: textos.botonSiAnuncios },
        { id: ID.anunciosNo, texto: textos.botonNoAnuncios },
      ],
    };
  }

  private pregunta(ninos: readonly NinoConFichas[]) {
    return {
      texto: textos.pedirAvisos(ninos.map((n) => n.academiaNombre)),
      botones: [
        { id: ID.avisosSi, texto: textos.botonSiAvisos },
        { id: ID.avisosNo, texto: textos.botonNoAvisos },
      ],
    };
  }

  private async alTocar(
    m: MensajeWhatsAppEntrante,
    id: string,
    familia: Familia,
  ): Promise<RespuestaBot> {
    if (id.startsWith(ID.consulta)) {
      const [consulta, personaId] = id.slice(ID.consulta.length).split(':');
      const nino = familia.ninos.find((n) => n.personaId === personaId);

      if (esConsulta(consulta) && (nino || !personaId)) {
        return this.consultar(consulta, nino, familia);
      }
    }

    if (id.startsWith(ID_VER_MAS)) {
      const mas = await this.avisos.verMas(id.slice(ID_VER_MAS.length), familia.usuarioId);

      if (!mas) return { texto: textos.avisoYaNoEsta() };
      if ('respuesta' in mas) return mas.respuesta;

      return this.consultar(
        mas.consulta,
        familia.ninos.find((n) => n.personaId === mas.personaId),
        familia,
      );
    }

    if (id.startsWith(ID.pregunta) && this.agente.activo) {
      const ficha = fichasDe(familia).find((f) => f.jugadorId === id.slice(ID.pregunta.length));
      const sesion = await this.sesiones.leer(m);
      const pregunta = sesion?.flujoId === FLUJO ? leerTexto(sesion.datos, 'pregunta') : '';

      if (ficha && pregunta) return this.responder(m, pregunta, ficha, [], familia);
    }

    return this.menu(familia);
  }

  // ---- Consultas con botones ----

  private async menu(familia: Familia): Promise<RespuestaBot> {
    const [conCobros, acepta] = await Promise.all([
      this.familia.cobrosDe(familia.ninos),
      this.avisos.acepta(familia.usuarioId),
    ]);
    const origen = this.config.get('PANEL_ORIGEN')?.trim().replace(/\/+$/, '');

    return {
      texto: textos.menu(
        familia.ninos.map(presentado),
        this.agente.activo,
        this.avisos.activo && !acepta,
      ),
      botones: [
        ...consultasPara(conCobros.size > 0).map((c) => ({
          id: `${ID.consulta}${c}`,
          texto: textos.consulta[c],
        })),
        ...(origen?.startsWith('https://')
          ? [{ id: 'wa:abrir', texto: textos.botonAbrir, url: `${origen}/ingresar` }]
          : []),
      ],
    };
  }

  private async consultar(
    consulta: Consulta,
    elegido: NinoConFichas | undefined,
    familia: Familia,
  ): Promise<RespuestaBot> {
    const cobrosPorAcademia = await this.familia.cobrosDe(familia.ninos);
    const posibles =
      consulta === 'pagos'
        ? familia.ninos.filter((n) => cobrosPorAcademia.has(n.academiaId))
        : familia.ninos;
    const nino = elegido ?? (posibles.length === 1 ? posibles[0] : undefined);

    if (!nino && posibles.length > 1) {
      return {
        texto: textos.deQuien(textos.consulta[consulta]),
        botones: conRotuloUnico(
          posibles.map((n) => ({
            id: `${ID.consulta}${consulta}:${n.personaId}`,
            texto: nombreEntre(n, posibles),
          })),
        ),
      };
    }
    if (!nino || (consulta === 'pagos' && !cobrosPorAcademia.has(nino.academiaId))) {
      return { texto: textos.sinCobros() };
    }

    const texto =
      consulta === 'proximo'
        ? await this.proximo(nino)
        : consulta === 'ultimo'
          ? await this.ultimo(nino)
          : await this.pagos(nino, familia, cobrosPorAcademia.get(nino.academiaId) ?? null);
    const botones = consultasPara(cobrosPorAcademia.has(nino.academiaId))
      .filter((c) => c !== consulta)
      .map((c) => ({ id: `${ID.consulta}${c}:${nino.personaId}`, texto: textos.consulta[c] }));

    return enUnSoloMensaje(texto, [
      ...botones,
      ...(familia.ninos.length > 1 ? [{ id: ID.menu, texto: textos.botonMenu }] : []),
    ]);
  }

  private async proximo(nino: NinoConFichas): Promise<string> {
    const hoy = hoyLocal();
    const { pendientes } = await this.partidos.deHijo(equiposDe(nino), temporadaActual(), hoy);
    // Uno viejo que sigue abierto (o se reabrió para corregirlo) no es el próximo.
    const partido = pendientes.find((p) => p.fecha >= hoy && !p.torneo?.sinFecha);

    return textos.proximo(presentado(nino), partido ?? null, hoy);
  }

  private async ultimo(nino: NinoConFichas): Promise<string> {
    const equipos = equiposDe(nino);
    const temporada = temporadaActual();
    // En enero el último partido es todavía del año anterior.
    const partido =
      (await this.partidos.deHijo(equipos, temporada)).jugados[0] ??
      (await this.partidos.deHijo(equipos, temporada - 1)).jugados[0];

    if (!partido) return textos.sinResultados(presentado(nino));

    const ficha = await this.partidos.fichaDeHijo(
      equipos,
      new Set(nino.fichas.map((f) => f.jugadorId)),
      partido.id,
    );

    return textos.ultimo(presentado(nino), partido, ficha.hijo);
  }

  private async pagos(
    nino: NinoConFichas,
    familia: Familia,
    instruccionesPago: string | null,
  ): Promise<string> {
    const suyos = (await this.familia.pagos(familia.usuarioId)).find(
      (p) => p.personaId === nino.personaId,
    );
    const pendientes = suyos?.pendientes.filter((c) => !c.estado.pagada) ?? [];

    return pendientes.length > 0
      ? cobros.misPagos([
          {
            nombre: nino.nombre,
            academia: nino.academiaNombre,
            instruccionesPago,
            pendientes,
            pagadas: [],
          },
        ])
      : textos.alDia(presentado(nino), suyos?.ultimosPagos[0] ?? null);
  }

  // ---- Preguntas a la IA ----

  private async preguntar(
    m: MensajeWhatsAppEntrante,
    texto: string,
    familia: Familia,
  ): Promise<RespuestaBot> {
    const pregunta = texto.slice(0, MAX_LARGO_PREGUNTA);
    const fichas = fichasDe(familia);

    if (fichas.length === 0) return this.menu(familia);

    const sesion = await this.sesiones.leer(m);
    const datos = sesion?.flujoId === FLUJO ? sesion.datos : {};
    const deQuien = mencionados(pregunta, familia.ninos);
    const candidatas = deQuien.length > 0 ? fichas.filter((f) => deQuien.includes(f.nino)) : fichas;
    // Si no dice de quién, sigue hablando del mismo de la pregunta anterior.
    const anterior = candidatas.find((f) => f.jugadorId === leerTexto(datos, 'jugadorId'));
    const ficha = candidatas.length === 1 ? candidatas[0] : anterior;

    if (ficha) {
      const anteriores = ficha === anterior ? leerAnteriores(datos.anteriores) : [];
      return this.responder(m, pregunta, ficha, anteriores, familia);
    }

    await this.sesiones.guardar(m, { flujoId: FLUJO, pasoId: 'de-quien', datos: { pregunta } });

    return {
      texto: textos.deQuien(),
      botones: conRotuloUnico(
        candidatas.map((f) => ({
          id: `${ID.pregunta}${f.jugadorId}`,
          texto:
            f.nino.fichas.length > 1
              ? `${nombreEntre(f.nino, familia.ninos)} · ${f.equipoNombre}`
              : nombreEntre(f.nino, familia.ninos),
        })),
      ),
    };
  }

  private async responder(
    m: MensajeWhatsAppEntrante,
    pregunta: string,
    ficha: Ficha,
    anteriores: IntercambioIa[],
    familia: Familia,
  ): Promise<RespuestaBot> {
    const r = await this.agente.preguntar({
      equipoId: ficha.equipoId,
      equipoNombre: ficha.equipoNombre,
      pregunta,
      usuarioId: familia.usuarioId,
      familia: { jugadorId: ficha.jugadorId },
      anteriores,
    });

    if (r.tipo === 'cuota') return { texto: textos.cuotaIa(r.limite) };
    if (r.tipo === 'error') return { texto: textos.iaNoPudo() };

    await this.sesiones.guardar(m, {
      flujoId: FLUJO,
      pasoId: 'conversar',
      datos: {
        jugadorId: ficha.jugadorId,
        anteriores: [
          ...anteriores,
          { pregunta: r.preguntaAnonima ?? '', respuesta: r.respuestaAnonima ?? '' },
        ].slice(-2),
      },
    });

    return enUnSoloMensaje(`${r.texto}\n\n_${ficha.nino.academiaNombre}_`, [
      { id: ID.menu, texto: textos.botonMenu },
    ]);
  }
}

const esConsulta = (id: string): id is Consulta => ['proximo', 'ultimo', 'pagos'].includes(id);

const consultasPara = (conCobros: boolean): Consulta[] =>
  conCobros ? ['proximo', 'ultimo', 'pagos'] : ['proximo', 'ultimo'];

const equiposDe = (n: NinoConFichas) => n.equipos.map((e) => e.id);

const presentado = (n: NinoConFichas) => ({
  nombre: nombreDePila(n.nombre),
  academia: n.academiaNombre,
});

const fichasDe = (familia: Familia): Ficha[] =>
  familia.ninos.flatMap((nino) => nino.fichas.map((f) => ({ ...f, nino })));

/** El nombre de pila, o el completo si dos hermanos lo comparten. */
function nombreEntre(nino: NinoConFichas, todos: readonly NinoConFichas[]): string {
  const pila = nombreDePila(nino.nombre);

  return todos.filter((n) => nombreDePila(n.nombre) === pila).length > 1 ? nino.nombre : pila;
}

/** WhatsApp rechaza dos botones con el mismo rótulo, y los largos los corta. */
function conRotuloUnico(botones: Boton[]): Boton[] {
  const largo =
    botones.length > MAX_BOTONES_RESPUESTA
      ? MAX_CARACTERES_TITULO_FILA
      : MAX_CARACTERES_ROTULO_BOTON;
  const cortos = new Set(botones.map((b) => b.texto.slice(0, largo - 1)));

  return cortos.size === botones.length
    ? botones
    : botones.map((b, i) => ({ ...b, texto: `${i + 1}. ${b.texto}` }));
}

/** Con botones el texto cabe menos: si no entra, van sin ellos para no gastar dos mensajes. */
function enUnSoloMensaje(texto: string, botones: Boton[]): RespuestaBot {
  if (texto.length <= MAX_CARACTERES_CUERPO) return { texto, botones };

  return {
    texto:
      texto.length > MAX_CARACTERES_TEXTO ? `${texto.slice(0, MAX_CARACTERES_TEXTO - 1)}…` : texto,
  };
}

/** Lo guardado en la sesión vuelve como `unknown`: se valida antes de usarlo. */
function leerAnteriores(valor: unknown): IntercambioIa[] {
  return Array.isArray(valor)
    ? valor.filter(
        (i: Partial<IntercambioIa> | null): i is IntercambioIa =>
          typeof i?.pregunta === 'string' && typeof i.respuesta === 'string',
      )
    : [];
}
