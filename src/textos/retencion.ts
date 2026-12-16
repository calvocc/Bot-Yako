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
  /** Aviso al director por chat privado cuando una familia entra o empeora en rojo. */
  avisoDirectorRojo: (datos: {
    academiaNombre: string;
    familiaNombre: string;
    hijos: readonly string[];
    equipos: readonly string[];
    score: number;
    tendencia: TendenciaSemaforo;
    causaPrincipal: string;
    accionSugerida: string;
  }): string => {
    const quienes = datos.hijos.length > 0 ? datos.hijos.join(', ') : datos.familiaNombre;
    const eqTexto = datos.equipos.length > 0 ? ` (${datos.equipos.join(', ')})` : '';

    return [
      `🚨 Alerta de retención — ${datos.academiaNombre}`,
      '',
      `🔴 ${quienes}${eqTexto}`,
      `Riesgo: ${datos.score}/100 (${etiquetaTendencia(datos.tendencia)})`,
      `Motivo principal: ${datos.causaPrincipal}`,
      `👉 Acción sugerida: ${datos.accionSugerida}`,
      '',
      'Cuando hables con la familia, márcalo en la sección Retención del panel para apagar este aviso.',
    ].join('\n');
  },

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
