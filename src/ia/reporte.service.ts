import { Injectable, Logger } from '@nestjs/common';
import { TypedConfigService } from '../config/config.service';
import type {
  AnalisisJugador,
  FortalezaAnalisis,
  PedidoAnalisis,
  ResultadoAnalisis,
} from '../estadisticas/analisis';
import { AmbitoService } from '../estadisticas/ambito';
import { temporadaActual } from '../estadisticas/estadisticas.service';
import { calidadDeTiro } from '../estadisticas/analitica';
import { hechosDelReporte, type HechosDelReporte } from '../estadisticas/reporte';
import { ConsultasIaRepo } from './consultas-ia.repo';
import { ProveedorIa } from './proveedor-ia';
import { Seudonimos } from './seudonimos';
import { inicioDelDiaLocal } from '../partidos/fechas';

const MAX_TOKENS = 700;
const FORTALEZAS = 3;

/**
 * Las reglas del reporte no cambian entre chicos: van primero, así los
 * proveedores que cachean el comienzo del prompt lo reaprovechan.
 */
export const REGLAS_REPORTE = `Eres el asistente de Yako, un bot que registra los partidos de equipos de fútbol infantil (niños de 8 a 12 años). Escribes el análisis del torneo (o de la temporada) de UN jugador para su familia y su entrenador, a partir de los datos que te pasa el bot en JSON.

Responde SOLO con un objeto JSON con estas claves:
{"resumen": string, "fortalezas": [{"cifra": string, "unidad": string, "texto": string}], "mejorar": string, "meta": string}

- resumen: 2 o 3 oraciones (máximo 420 caracteres). Cuántos partidos y minutos jugó y lo más importante que aportó.
- fortalezas: exactamente 3. "cifra" es un número corto tomado de los datos ("2.3", "3", "+0.5"); "unidad" dice qué es, en pocas palabras ("GOLES CADA 60'", "APORTES DE GOL", "RECUPERACIONES"); "texto" explica en una oración (máximo 120 caracteres) por qué es bueno.
- mejorar: 1 o 2 oraciones (máximo 220 caracteres) sobre algo para seguir creciendo, dicho en positivo, con un consejo práctico.
- meta: una meta concreta y medible para el próximo torneo (máximo 110 caracteres), por ejemplo "Llegar a 3 tiros al arco cada 60 minutos".

Reglas:
- Español, tono positivo y formativo, texto plano: sin markdown ni emojis.
- Usa SOLO cifras que estén en los datos. Nunca inventes ni estimes números. Si un dato no está, no lo menciones.
- El jugador aparece con un alias (por ejemplo J19). Escríbelo tal cual: el bot lo reemplaza por su nombre.
- Compáralo solo consigo mismo (cadaSesenta.comparacion: antes y ahora). Nunca lo compares con sus compañeros ni hables de otros chicos.
- Si "confianza" es "baja" o no hay comparación, no saques conclusiones de las cifras cada 60 minutos: apóyate en los totales.
- Nada de críticas al entrenador ni a las decisiones de quién juega.`;

/**
 * El "🧠 Análisis" de la ficha: un solo pedido a la IA, sin herramientas,
 * con los hechos ya calculados (`hechosDelReporte`) y la respuesta en JSON
 * estructurado. Usa el mismo tope diario que las preguntas (el del staff
 * del equipo o el de cada familia) y queda registrado igual, anonimizado.
 */
@Injectable()
export class ReporteIaService {
  private readonly logger = new Logger(ReporteIaService.name);

  constructor(
    private readonly proveedor: ProveedorIa,
    private readonly ambitos: AmbitoService,
    private readonly consultas: ConsultasIaRepo,
    private readonly config: TypedConfigService,
  ) {}

  async analizar(pedido: PedidoAnalisis, ahora: Date = new Date()): Promise<ResultadoAnalisis> {
    const familia = pedido.audiencia === 'familia';
    const inicioDelDia = inicioDelDiaLocal(ahora);

    const limite = this.config.get(
      familia ? 'IA_PREGUNTAS_FAMILIA_POR_DIA' : 'IA_PREGUNTAS_POR_DIA',
    );
    const hechas = familia
      ? await this.consultas.contarDeFamiliaDesde(pedido.usuarioId, inicioDelDia)
      : await this.consultas.contarDelStaffDesde(pedido.equipoId, inicioDelDia);

    if (hechas >= limite) return { tipo: 'cuota', limite };

    const inicio = Date.now();

    try {
      const temporada = pedido.temporada ?? temporadaActual(ahora);
      const datos = await this.ambitos.datosDe(pedido.equipoId, temporada, { tipo: 'temporada' });
      const hechos = hechosDelReporte(
        datos,
        pedido.ambito,
        pedido.jugadorId,
        `Temporada ${temporada}`,
      );

      if (!hechos) throw new Error('El jugador no jugó en ese ámbito');

      const seudonimos = new Seudonimos([
        ...datos.plantilla,
        ...datos.filas
          .filter((f) => !datos.plantilla.some((j) => j.id === f.jugadorId))
          .map((f) => ({ id: f.jugadorId, nombre: f.nombre, dorsal: f.dorsal })),
      ]);
      const alias = seudonimos.alias(pedido.jugadorId);
      const entrada = JSON.stringify(datosParaLaIa(hechos, alias));
      const respuesta = await this.proveedor.responder({
        sistema: REGLAS_REPORTE,
        mensajes: [{ rol: 'usuario', texto: entrada }],
        herramientas: [],
        maxTokens: MAX_TOKENS,
        formato: 'json',
      });
      const anonimo = leerAnalisis(respuesta.texto ?? '');

      if (!anonimo) throw new Error('La IA no devolvió el JSON del reporte');

      await this.consultas.registrar({
        equipoId: pedido.equipoId,
        usuarioId: pedido.usuarioId,
        audiencia: pedido.audiencia,
        proveedor: this.proveedor.proveedor,
        modelo: this.proveedor.modelo,
        preguntaAnonima: `[reporte] ${alias} · ${hechos.ambito}`,
        respuestaAnonima: JSON.stringify(anonimo),
        herramientasUsadas: [],
        tokensEntrada: respuesta.uso.entrada,
        tokensSalida: respuesta.uso.salida,
        latenciaMs: Date.now() - inicio,
      });

      // En el reporte, el chico va por su nombre de pila ("Jacob jugó…").
      const pila = hechos.fila.nombre.split(/\s+/)[0] || hechos.fila.nombre;
      const nombrar = (texto: string) =>
        seudonimos.revertir(texto.replace(new RegExp(`\\b${alias}\\b`, 'g'), pila));

      return {
        tipo: 'analisis',
        analisis: {
          resumen: nombrar(anonimo.resumen),
          fortalezas: anonimo.fortalezas.map((f) => ({
            cifra: f.cifra,
            unidad: nombrar(f.unidad),
            texto: nombrar(f.texto),
          })),
          mejorar: nombrar(anonimo.mejorar),
          meta: nombrar(anonimo.meta),
        },
        comparacion: hechos.comparacion,
      };
    } catch (error) {
      this.logger.warn(`La IA no pudo armar el reporte: ${(error as Error).message}`);

      return { tipo: 'error' };
    }
  }
}

/** Lo que ve la IA: solo el alias, ningún nombre, y solo datos de este chico. */
export function datosParaLaIa(hechos: HechosDelReporte, alias: string): Record<string, unknown> {
  const { fila, cadaSesenta, comparacion } = hechos;
  const tiro = calidadDeTiro(fila);

  return {
    jugador: alias,
    posicion: fila.esArquero ? 'arquero' : undefined,
    ambito: hechos.ambito,
    partidosDelEquipo: hechos.partidosDelEquipo,
    partidosJugados: fila.partidos,
    minutos: fila.partidosConReloj > 0 ? fila.minutos : null,
    notaPromedio: fila.promedio !== null ? Math.round(fila.promedio * 10) / 10 : null,
    totales: {
      goles: fila.goles,
      asistencias: fila.asistencias,
      tirosAlArco: fila.tirosAlArco,
      tirosAfuera: fila.tirosAfuera,
      precisionDeTiro: tiro.precision,
      regates: fila.regates,
      pases: fila.pases,
      recuperaciones: fila.recuperaciones,
      rechazos: fila.rechazos,
      bloqueos: fila.bloqueos,
      faltasRecibidas: fila.faltasRecibidas,
      faltasCometidas: fila.faltasCometidas,
      ...(fila.esArquero
        ? {
            atajadas: fila.atajadas,
            penalesAtajados: fila.penalesAtajados,
            salidasCentro: fila.salidasCentro,
            golesRecibidos: fila.golesRecibidos,
          }
        : {}),
      amarillas: fila.amarillas,
      rojas: fila.rojas,
    },
    cadaSesenta: {
      minutosConReloj: cadaSesenta.minutos,
      confianza: cadaSesenta.confianza,
      goles: cadaSesenta.goles,
      aportesDeGol: cadaSesenta.aportesDeGol,
      tiros: cadaSesenta.tiros,
      recuperaciones: cadaSesenta.recuperaciones,
      rechazos: cadaSesenta.rechazos,
      comparacion:
        comparacion.filas.length > 0
          ? { antes: comparacion.anterior, ahora: comparacion.actual, filas: comparacion.filas }
          : null,
    },
    porTorneo:
      hechos.torneos.length > 1
        ? hechos.torneos.map((t) => ({
            torneo: t.nombre,
            partidos: t.partidos,
            minutos: t.minutos,
            goles: t.goles,
            asistencias: t.asistencias,
            recuperaciones: t.recuperaciones,
          }))
        : undefined,
  };
}

/**
 * Lo que devolvió la IA, validado: si falta algo o no es JSON, `null`.
 * Acepta el JSON envuelto en ```json … ``` por si el modelo lo agrega.
 */
export function leerAnalisis(texto: string): AnalisisJugador | null {
  const limpio = texto
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  let valor: unknown;

  try {
    valor = JSON.parse(limpio);
  } catch {
    return null;
  }

  if (!valor || typeof valor !== 'object') return null;

  const objeto = valor as Record<string, unknown>;
  const texto_ = (v: unknown, maximo: number) =>
    typeof v === 'string' && v.trim() ? v.trim().slice(0, maximo) : null;
  const resumen = texto_(objeto.resumen, 600);
  const mejorar = texto_(objeto.mejorar, 320);
  const meta = texto_(objeto.meta, 160);
  const fortalezas: FortalezaAnalisis[] = Array.isArray(objeto.fortalezas)
    ? objeto.fortalezas.flatMap((f: unknown) => {
        if (!f || typeof f !== 'object') return [];

        const { cifra, unidad, texto: explicacion } = f as Record<string, unknown>;
        const c = typeof cifra === 'number' ? String(cifra) : texto_(cifra, 8);
        const u = texto_(unidad, 28);
        const t = texto_(explicacion, 180);

        return c && u && t ? [{ cifra: c, unidad: u, texto: t }] : [];
      })
    : [];

  if (!resumen || !mejorar || !meta || fortalezas.length === 0) return null;

  return { resumen, fortalezas: fortalezas.slice(0, FORTALEZAS), mejorar, meta };
}
