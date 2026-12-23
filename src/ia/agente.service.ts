import { Injectable, Logger } from '@nestjs/common';
import { AmbitoService } from '../estadisticas/ambito';
import { temporadaActual } from '../estadisticas/estadisticas.service';
import { TypedConfigService } from '../config/config.service';
import { ConsultasIaRepo } from './consultas-ia.repo';
import { HerramientasEquipo } from './herramientas/herramientas';
import { ProveedorIa, type MensajeIa } from './proveedor-ia';
import { Seudonimos } from './seudonimos';
import { hoyLocal, inicioDelDiaLocal } from '../partidos/fechas';

/** Un intercambio anterior de la misma conversación, ya anonimizado. */
export interface IntercambioIa {
  pregunta: string;
  respuesta: string;
}

export type CuotaAgotada = Extract<ResultadoPregunta, { tipo: 'cuota' }>;

export type ResultadoPregunta =
  | { tipo: 'respuesta'; texto: string; consultaId: string }
  | { tipo: 'cuota'; limite: number; motivoInvitada?: string; etapaInvitada?: string }
  | { tipo: 'error' };

export type ConsultaCuotaIaEquipoInvitada = (
  equipoId: string,
  ahora: Date,
) => Promise<{
  etapa: string;
  motivo: string;
  limiteSemanal: number;
  usadasSemana: number;
} | null>;

/** Vueltas de herramientas como mucho; en la última ya no se ofrecen y tiene que contestar. */
const MAXIMO_VUELTAS = 4;
const MAX_TOKENS = 900;
/** Cuántos intercambios anteriores se le recuerdan, para preguntas de seguimiento. */
const INTERCAMBIOS_RECORDADOS = 2;

/** Una familia pregunta sobre su hijo: el bot ya verificó el vínculo. */
export interface PreguntaDeFamilia {
  jugadorId: string;
  /** En la respuesta, los demás niños salen sin nombre (rankings, goleadores). */
  ocultarOtros?: boolean;
}

/**
 * Las reglas no cambian entre preguntas ni entre equipos: van primero, así
 * los proveedores que cachean el comienzo del prompt lo reaprovechan.
 */
export const REGLAS = `Eres el asistente de estadísticas y entrenamiento de Yako, un bot que registra los partidos de equipos de fútbol infantil (niños de 8 a 12 años). Respondes preguntas sobre un equipo y sus jugadores: del staff (entrenadores) o de la familia de un jugador. Quién pregunta va al final, con el plantel.

Reglas:
- Responde en español, breve y claro, para leer en Telegram, con el formato de más abajo.
- En las estadísticas, usa SOLO cifras que te devuelvan las herramientas. Nunca inventes ni estimes números. Si no tienes el dato, dilo.
- Si una herramienta marca un dato como no confiable (datosNoConfiables) o la confianza es "baja", avísalo y no saques conclusiones de ese dato.
- Los jugadores aparecen con alias (por ejemplo J19). Escribe siempre el alias tal cual, sin cambiarlo ni explicarlo: el bot lo reemplaza por el nombre.
- Si en la pregunta aparecen varios alias separados por "/" (por ejemplo "J8/J11"), el nombre es ambiguo: pregunta a cuál se refiere antes de consultar.
- Puedes armar rankings y comparar jugadores: es fútbol y la competencia es parte del juego. Para cualquier "quién es el mejor / el más… / el goleador" usa ranking_jugada y respeta su orden: en goles, asistencias, tiros y demás jugadas va por el total en todos los partidos (quien tiene más, va arriba). Si hay empate en el total, dilo. Puedes sumar el ritmo cada 60 minutos como dato al lado, nunca para reordenar. Si alguien jugó pocos partidos o pocos minutos, menciónalo con ⏳. Precisión y definición van por % ajustado: explícalo con la cifra real y sus tiros.
- Para el detalle partido por partido de un jugador ("en qué partidos marcó", "contra quién", "cómo le fue en cada partido") usa partidos_jugador: ese dato sí lo tienes. Responde con una línea por partido, con fecha, rival y la cifra (por ejemplo "⚽ 16/08 vs <rival> · 2 goles"). Si son muchos, muestra solo los que responden la pregunta o agrúpalos por torneo.
- Para cómo cambió el marcador dentro de los partidos ("cuántos empezamos ganando y perdimos", remontadas, quién marcó primero) usa evolucion_marcador: ordena los goles por su minuto, así que ese dato sí lo tienes. Si trae "noAnalizados", dilo en una línea.
- Cuando digas cuántos goles, asistencias, tiros, recuperaciones o cualquier jugada tiene alguien, da su total: "total" en ranking_jugada o los totales de ficha_jugador.
- Son niños: tono positivo y formativo, sin descalificar a nadie. Lo que haya que trabajar, dilo como un objetivo concreto.
- Las herramientas usan la temporada actual. Si preguntan por otro año ("el año pasado", "en 2025"), pasa temporada con ese año; para comparar años, consulta cada uno. Solo hay datos de las temporadas de la lista.
- También puedes dar consejos de fútbol formativo: ejercicios para casa o las vacaciones, técnica, cómo prepararse para la pretemporada, descanso, hidratación y motivación. Si el consejo es para un jugador, consulta antes ficha_jugador y apóyalo en sus datos: lo que ya hace bien y lo que tiene que trabajar. Son niños de 8 a 12 años: ejercicios con balón, juegos, coordinación y su propio peso, sesiones cortas (20–30 minutos), sin pesas, sin dietas ni suplementos y sin cargas de adulto. Las repeticiones y minutos de un ejercicio son sugerencias tuyas, no estadísticas del chico: no las presentes como datos.
- Si mencionan dolor, una lesión o algo médico, no des un tratamiento: recomienda parar y consultar a su médico o pediatra.
- Si la pregunta no tiene que ver con el fútbol ni con el equipo, responde amablemente que solo puedes ayudar con eso.

Formato (el mismo de los mensajes del bot):
- Primera línea: un título con emoji, de qué hablas y el ámbito. Por ejemplo "📋 Sub-11 — Temporada 2026", "👤 <alias del jugador> — Temporada 2026", "⚽ Goleadores — Temporada 2026".
- Después, bloques separados por una línea en blanco. Cada bloque abre con un rótulo en MAYÚSCULAS con su emoji (🏟️ RESULTADOS, ⚽ GOLES, 🎯 TIROS, ⏱️ JUEGO, ⚽ ATAQUE, 🔄 DEFENSA, 🏃 EJERCICIOS…). Si la respuesta es corta, sin rótulos.
- Un dato por línea, con el número primero; varios datos en la misma línea van separados con " · ". Nada de párrafos largos.
- Rankings: 🥇, 🥈 y 🥉 para los tres primeros, "4.", "5."… desde el cuarto, y ⏳ para quien tiene poca muestra. Si dos empatan, comparten el puesto (mismo emoji o número).
- ⚠️ antes de un dato poco confiable; ℹ️ para explicar en una línea cómo se calculó algo.
- Cuando sea útil, cierra con 💡 y una sugerencia práctica para quien pregunta (1 línea).
- Usa solo estos emojis: 📋 equipo, 👤 jugador, 🏟️ resultados, 🟢 ganados, 🟡 empates, 🔴 perdidos, ⚽ goles, 🅰️ asistencias, 🎯 tiros, 🔄 recuperaciones, 🧹 rechazos, 🤹 regates, 🧤 atajadas, 🟨 🟥 tarjetas, ⏱️ minutos, ⭐ nota, 📈 lo mejor, 🔧 a trabajar, 🏃 ejercicios, 🥇 🥈 🥉 ⏳ ⚠️ ℹ️ 💡.
- Texto plano: sin markdown, sin asteriscos ni tablas. Unas 15 líneas como mucho. No agregues despedidas ni "puedes seguir preguntando": eso lo pone el bot.

Ejemplo del formato (las cifras son de ejemplo: usa siempre las de las herramientas):
📋 Sub-11 — Temporada 2026

🏟️ RESULTADOS
22 partidos · 🟢 5 ganados · 🟡 6 empates · 🔴 11 perdidos

⚽ GOLES
52 a favor · 70 en contra

⚠️ Los regates solo se anotaron en 6 de 22 partidos: ese dato todavía no es confiable.

💡 Trabajar el orden defensivo para recibir menos goles, sin perder la llegada al arco.`;

/**
 * Una pregunta del staff: la pregunta va a la IA con las herramientas del equipo; la IA
 * pide datos, el bot los calcula y la IA redacta. Independiente del
 * proveedor (`ProveedorIa`).
 */
@Injectable()
export class AgenteService {
  private readonly logger = new Logger(AgenteService.name);
  private cuotaInvitada?: ConsultaCuotaIaEquipoInvitada;

  constructor(
    private readonly proveedor: ProveedorIa,
    private readonly ambitos: AmbitoService,
    private readonly consultas: ConsultasIaRepo,
    private readonly config: TypedConfigService,
  ) {}

  registrarCuotaInvitada(fn: ConsultaCuotaIaEquipoInvitada): void {
    this.cuotaInvitada = fn;
  }

  get activo(): boolean {
    return this.proveedor.activo;
  }

  /**
   * El tope del staff de un equipo, si ya se alcanzó: el semanal de la
   * academia invitada primero, después el diario. Lo comparte todo lo que el
   * staff le pide a la IA (también crear partidos escribiendo).
   */
  async cuotaDelStaff(equipoId: string, ahora: Date): Promise<CuotaAgotada | null> {
    const invitada = await this.cuotaInvitada?.(equipoId, ahora);

    if (invitada && invitada.usadasSemana >= invitada.limiteSemanal) {
      return {
        tipo: 'cuota',
        limite: invitada.limiteSemanal,
        motivoInvitada: invitada.motivo,
        etapaInvitada: invitada.etapa,
      };
    }

    const limite = this.config.get('IA_PREGUNTAS_POR_DIA');
    const hechas = await this.consultas.contarDelStaffDesde(equipoId, inicioDelDiaLocal(ahora));

    return hechas >= limite ? { tipo: 'cuota', limite } : null;
  }

  private async cuotaDeFamilia(
    usuarioId: string | undefined,
    ahora: Date,
  ): Promise<CuotaAgotada | null> {
    const limite = this.config.get('IA_PREGUNTAS_FAMILIA_POR_DIA');

    if (!usuarioId) return { tipo: 'cuota', limite };

    const hechas = await this.consultas.contarDeFamiliaDesde(usuarioId, inicioDelDiaLocal(ahora));

    return hechas >= limite ? { tipo: 'cuota', limite } : null;
  }

  async preguntar(entrada: {
    equipoId: string;
    equipoNombre: string;
    pregunta: string;
    /** Quién pregunta: para el tope de cada familia y el registro. */
    usuarioId?: string;
    /** Si viene, pregunta una familia y la IA solo ve a ese chico. */
    familia?: PreguntaDeFamilia;
    anteriores?: readonly IntercambioIa[];
    ahora?: Date;
  }): Promise<ResultadoPregunta & { preguntaAnonima?: string; respuestaAnonima?: string }> {
    const ahora = entrada.ahora ?? new Date();
    const { familia } = entrada;
    const cuota = familia
      ? await this.cuotaDeFamilia(entrada.usuarioId, ahora)
      : await this.cuotaDelStaff(entrada.equipoId, ahora);

    if (cuota) return cuota;

    const inicio = Date.now();

    try {
      const actual = temporadaActual(ahora);
      const [datos, conDatos] = await Promise.all([
        this.ambitos.datosDe(entrada.equipoId, actual, { tipo: 'temporada' }),
        this.ambitos.temporadasCon(entrada.equipoId),
      ]);
      const seudonimos = new Seudonimos([
        ...datos.plantilla,
        ...datos.filas
          .filter((f) => !datos.plantilla.some((j) => j.id === f.jugadorId))
          .map((f) => ({ id: f.jugadorId, nombre: f.nombre, dorsal: f.dorsal })),
      ]);
      if (familia && !datos.plantilla.some((j) => j.id === familia.jugadorId)) {
        throw new Error('El jugador de la familia no está en el plantel del equipo');
      }

      const herramientas = new HerramientasEquipo(datos, seudonimos, familia?.jugadorId, {
        actual,
        cargar: (anio) => this.ambitos.datosDe(entrada.equipoId, anio, { tipo: 'temporada' }),
      });
      const preguntaAnonima = seudonimos.anonimizar(entrada.pregunta);
      const { texto, usadas, uso } = await this.conversar(
        herramientas,
        contextoDelEquipo(
          herramientas,
          ahora,
          familia ? seudonimos.alias(familia.jugadorId) : null,
          conDatos,
        ),
        [
          ...(entrada.anteriores ?? [])
            .slice(-INTERCAMBIOS_RECORDADOS)
            .flatMap((i): MensajeIa[] => [
              { rol: 'usuario', texto: i.pregunta },
              { rol: 'asistente', texto: i.respuesta },
            ]),
          { rol: 'usuario', texto: preguntaAnonima },
        ],
      );
      const consultaId = await this.consultas.registrar({
        equipoId: entrada.equipoId,
        usuarioId: entrada.usuarioId,
        audiencia: familia ? 'familia' : 'staff',
        proveedor: this.proveedor.proveedor,
        modelo: this.proveedor.modelo,
        preguntaAnonima,
        respuestaAnonima: texto,
        herramientasUsadas: usadas,
        tokensEntrada: uso.entrada,
        tokensSalida: uso.salida,
        latenciaMs: Date.now() - inicio,
      });

      return {
        tipo: 'respuesta',
        texto: seudonimos.revertir(texto, familia?.ocultarOtros ? familia.jugadorId : undefined),
        consultaId,
        preguntaAnonima,
        respuestaAnonima: texto,
      };
    } catch (error) {
      this.logger.warn(`La IA no pudo responder: ${(error as Error).message}`);

      return { tipo: 'error' };
    }
  }

  /** El bucle de herramientas: pide, ejecuta, devuelve, hasta que conteste con texto. */
  private async conversar(
    herramientas: HerramientasEquipo,
    contexto: string,
    mensajes: MensajeIa[],
  ): Promise<{ texto: string; usadas: string[]; uso: { entrada: number; salida: number } }> {
    const usadas: string[] = [];
    const uso = { entrada: 0, salida: 0 };

    for (let vuelta = 1; vuelta <= MAXIMO_VUELTAS; vuelta += 1) {
      const ultima = vuelta === MAXIMO_VUELTAS;
      const respuesta = await this.proveedor.responder({
        sistema: `${REGLAS}\n\n${contexto}`,
        mensajes,
        herramientas: ultima ? [] : herramientas.definiciones,
        maxTokens: MAX_TOKENS,
      });

      uso.entrada += respuesta.uso.entrada;
      uso.salida += respuesta.uso.salida;

      if (respuesta.llamadas.length === 0 || ultima) {
        const texto = respuesta.texto?.trim();

        if (!texto) throw new Error('La IA no devolvió texto');

        return { texto, usadas, uso };
      }

      mensajes.push({ rol: 'asistente', texto: respuesta.texto, llamadas: respuesta.llamadas });

      // En paralelo (otro año puede necesitar cargarse), en el orden pedido.
      const resultados = await Promise.all(
        respuesta.llamadas.map((llamada) =>
          herramientas.ejecutar(llamada.nombre, llamada.argumentos),
        ),
      );

      for (const [i, llamada] of respuesta.llamadas.entries()) {
        usadas.push(llamada.nombre);
        mensajes.push({
          rol: 'herramienta',
          llamadaId: llamada.id,
          resultado: JSON.stringify(resultados[i]),
        });
      }
    }

    throw new Error('Se agotaron las vueltas');
  }
}

/**
 * Lo que cambia por pregunta: quién pregunta, plantel con alias y torneos.
 * Va después de las reglas. Para una familia, el "plantel" es solo su hijo.
 */
export function contextoDelEquipo(
  herramientas: HerramientasEquipo,
  ahora: Date,
  aliasDelHijo: string | null = null,
  temporadasConDatos: readonly number[] = [],
): string {
  const plantel = herramientas
    .plantel()
    .map((j) => `${j.alias}${j.posicion ? ` (${j.posicion})` : ''}`)
    .join(', ');
  const torneos = herramientas.torneos();

  const quien = aliasDelHijo
    ? [
        `Te pregunta la familia de ${aliasDelHijo}. Puedes darles rankings del equipo (ranking_jugada) y ubicar a ${aliasDelHijo} en ellos, pero la ficha detallada solo de ${aliasDelHijo}.`,
        `Si piden la ficha de otro chico, explica con amabilidad que el detalle solo se lo puedes dar de ${aliasDelHijo}.`,
        'La sugerencia final es para la familia: algo para animar o practicar en casa, nunca una crítica al entrenador ni a las decisiones de quién juega.',
      ]
    : ['Te pregunta el staff del equipo.'];

  return [
    ...quien,
    `Fecha de hoy: ${hoyLocal(ahora)}. Temporada ${temporadaActual(ahora)}.`,
    `${aliasDelHijo ? 'Jugador' : 'Plantel'}: ${plantel || 'sin jugadores'}.`,
    `Torneos de la temporada: ${torneos.length > 0 ? torneos.join(', ') : 'todavía no hay partidos cerrados'}.`,
    `Temporadas con datos: ${temporadasConDatos.length > 0 ? temporadasConDatos.join(', ') : 'ninguna todavía'}.`,
  ].join('\n');
}
