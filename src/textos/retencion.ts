import type { ColorSemaforo, TendenciaSemaforo } from '../retencion/calculo-riesgo';

export function iconoColorSemaforo(color: ColorSemaforo): string {
  switch (color) {
    case 'rojo':
      return '🔴';
    case 'amarillo':
      return '🟡';
    case 'verde':
      return '🟢';
  }
}

export function etiquetaTendencia(tendencia: TendenciaSemaforo): string {
  switch (tendencia) {
    case 'empeorando':
      return '↗ empeorando';
    case 'mejorando':
      return '↘ mejorando';
    case 'estable':
      return '→ estable';
  }
}

export const textosRetencion = {
  /** Bloque adicional de retención al final de `/alertas` para directores (admin). */
  bloqueAlertasBot: (
    familias: readonly {
      color: ColorSemaforo;
      hijos: readonly string[];
      score: number;
      causaPrincipal: string | null;
    }[],
  ): string => {
    if (familias.length === 0) return '';

    const lineas = ['❤️ Retención (familias en seguimiento de este equipo):'];
    for (const f of familias.slice(0, 8)) {
      const icono = iconoColorSemaforo(f.color);
      const causa = f.causaPrincipal ? ` — ${f.causaPrincipal}` : '';
      lineas.push(`• ${icono} ${f.hijos.join(', ')} (${f.score}/100)${causa}`);
    }
    if (familias.length > 8) {
      lineas.push(`… y ${familias.length - 8} más en el panel (Retención).`);
    }
    return lineas.join('\n');
  },
};
