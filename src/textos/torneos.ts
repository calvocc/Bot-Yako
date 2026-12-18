/** Textos de los torneos: avisos del calendario y `/torneo`. */

export interface LineaPartidoTorneo {
  /** "12 oct" o "hoy"; nulo si todavía no tiene fecha. */
  fecha: string | null;
  hora: string | null;
  rival: string;
  lugar: string | null;
  /** "Grupo A · Fecha 2", "Semifinal"… */
  etapa: string;
  estado: string;
}

const cuando = (fecha: string | null, hora: string | null, lugar?: string | null) =>
  fecha ? `${fecha}${hora ? ` ${hora}` : ''}${lugar ? ` · ${lugar}` : ''}` : 'sin fecha todavía';

export const textos = {
  avisos: {
    publicado: (
      torneo: string,
      equipo: string,
      partidos: number,
      primero: string | null,
      enlacePublico?: string | null,
    ) =>
      [
        `🏆 ${torneo}: se publicó el calendario de ${equipo}.`,
        `${partidos} partido(s) agendado(s).${primero ? ` El primero: ${primero}.` : ''}`,
        enlacePublico ? `Ver torneo: ${enlacePublico}` : 'Míralo con /torneo.',
      ].join('\n'),
    resultadoAprobado: (
      torneo: string,
      local: string,
      visitante: string,
      gl: number,
      gv: number,
      esWalkover: boolean,
      penales?: string | null,
      enlacePublico?: string | null,
    ) =>
      [
        esWalkover
          ? `⚖️ ${torneo}: resultado oficial (walkover)`
          : `✅ ${torneo}: resultado oficial aprobado`,
        `${local} ${gl}–${gv} ${visitante}${penales ? ` (penales ${penales})` : ''}.`,
        ...(enlacePublico
          ? [`Tabla y llaves: ${enlacePublico}`]
          : ['Consulta la tabla con /torneo.']),
      ].join('\n'),
    recordatorioPorAprobar: (torneo: string, porAprobar: number, enReclamo: number) => {
      const partes = [
        porAprobar > 0 ? `${porAprobar} por aprobar` : null,
        enReclamo > 0 ? `${enReclamo} en reclamo` : null,
      ].filter(Boolean);
      return [
        `⏱️ Recordatorio · ${torneo}`,
        `Tienes ${partes.join(' y ')} hace más de 48 horas.`,
        'Revísalos con /torneoaprobar o desde el panel web.',
      ].join('\n');
    },
    movido: (torneo: string, equipo: string, rival: string, antes: string, ahora: string) =>
      [
        `📅 ${torneo}: cambió el partido de ${equipo} contra ${rival}.`,
        `Antes: ${antes}`,
        `Ahora: ${ahora}`,
      ].join('\n'),
    llavesReprogramadas: (torneo: string, equipo: string, categoria: string) =>
      [
        `📅 ${torneo} (${categoria}): el organizador ajustó el formato de las llaves de ${equipo}.`,
        'Los cruces anteriores quedaron en pausa; te avisaremos cuando se publique el nuevo horario.',
      ].join('\n'),
    cuando,
  },

  torneo: {
    sinPartidos: () => 'Ese equipo no tiene partidos de torneo publicados.',
    titulo: (torneo: string) => `🏆 ${torneo}`,
    linea: (p: LineaPartidoTorneo) =>
      [
        `• ${cuando(p.fecha, p.hora)} · vs ${p.rival}`,
        `  ${p.etapa}${p.lugar ? ` · ${p.lugar}` : ''}${p.estado ? ` · ${p.estado}` : ''}`,
      ].join('\n'),
    proximos: 'Próximos',
    jugados: 'Jugados',
  },

  aprobar: {
    sinPendientes: () => 'No tienes partidos de torneo por aprobar en este momento.',
    salio: () => 'Listo, puedes volver a revisar resultados cuando quieras con /torneoaprobar.',
    todosListos: () => 'No quedan más partidos pendientes por aprobar.',
    aprobado: (local: string, visitante: string, gl: number, gv: number) =>
      `✅ Aprobado: ${local} ${gl}-${gv} ${visitante}. Ya cuenta para la tabla y goleadores.`,
    walkover: (local: string, visitante: string, gl: number, gv: number) =>
      `⚖️ Walkover aprobado: ${local} ${gl}-${gv} ${visitante}. Cuenta para la tabla (no para goleadores ni valla).`,
  },
};
