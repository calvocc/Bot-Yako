import { Injectable } from '@nestjs/common';
import type { AmbitoReporte, ComparacionCadaSesenta } from './reporte';

/** Una cifra destacada del reporte: "2.3 · GOLES CADA 60'" y por qué importa. */
export interface FortalezaAnalisis {
  cifra: string;
  unidad: string;
  texto: string;
}

/** El reporte redactado, ya con los nombres reales. */
export interface AnalisisJugador {
  resumen: string;
  fortalezas: FortalezaAnalisis[];
  mejorar: string;
  meta: string;
}

export interface PedidoAnalisis {
  equipoId: string;
  equipoNombre: string;
  jugadorId: string;
  ambito: AmbitoReporte;
  /** Año de la temporada; sin él, la actual. */
  temporada?: number;
  usuarioId: string;
  /** El staff analiza a cualquiera del equipo; una familia, solo a su hijo (ya verificado). */
  audiencia: 'staff' | 'familia';
}

export type ResultadoAnalisis =
  /** `comparacion` la calcula el bot (la tabla cada 60' del PDF), no la IA. */
  | { tipo: 'analisis'; analisis: AnalisisJugador; comparacion: ComparacionCadaSesenta }
  | { tipo: 'cuota'; limite: number }
  | { tipo: 'error' };

export type Analista = (pedido: PedidoAnalisis) => Promise<ResultadoAnalisis>;

/**
 * Dónde se enchufa quien redacta el "🧠 Análisis" de la ficha. `/stats` no
 * sabe nada de IA: la IA (`src/ia`) se registra acá al arrancar si tiene
 * clave, y sin ella el botón ni aparece. Así no hay dependencia circular
 * entre los módulos (la IA ya depende de las estadísticas).
 */
@Injectable()
export class RegistroAnalisis {
  private analista: Analista | null = null;

  registrar(analista: Analista): void {
    this.analista = analista;
  }

  get disponible(): boolean {
    return this.analista !== null;
  }

  analizar(pedido: PedidoAnalisis): Promise<ResultadoAnalisis> {
    return this.analista ? this.analista(pedido) : Promise.resolve({ tipo: 'error' });
  }
}
