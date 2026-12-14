import { describirFecha } from '../partidos/fechas';

/** Textos de `/ninos`: activar e inactivar niños en la academia. */
export const textos = {
  accion: 'activar o inactivar niños',
  preguntaAcademia: '¿En cuál academia?',
  sinNinos: (academia: string) =>
    `${academia} todavía no tiene niños. Cárgalos en un equipo con /plantilla.`,

  resumen: (academia: string, activos: number, programados: number, inactivos: number) =>
    [
      `👥 Niños de ${academia}`,
      '',
      `✅ Activos: ${activos}`,
      ...(programados > 0 ? [`⏳ De esos, se inactivan al cierre del mes: ${programados}`] : []),
      `⛔ Inactivos: ${inactivos}`,
      '',
      'Los niños activos de cada mes son los que se cobran. Toca uno para cambiarlo:',
    ].join('\n'),

  pagina: (actual: number, total: number) => `Página ${actual} de ${total}.`,
  sinEquipo: 'sin equipo',
  botonAnteriores: '◀ Anteriores',
  botonSiguientes: 'Siguientes ▶',

  icono: (estado: string, programado: boolean) =>
    programado ? '⏳' : estado === 'activo' ? '✅' : '⛔',

  detalle: (
    nombre: string,
    estado: string,
    programadoPara: string | null,
    equipos: readonly string[],
  ) =>
    [
      `👤 ${nombre}`,
      equipos.length > 0 ? `🏷️ ${equipos.join(', ')}` : '🏷️ Sin equipo',
      '',
      programadoPara
        ? `⏳ Activo hasta el ${describirFecha(programadoPara)}. Desde el día siguiente queda inactivo y ya no se cobra.`
        : estado === 'activo'
          ? '✅ Activo: aparece en asistencia, partidos y reportes, y cuenta para la factura del mes.'
          : '⛔ Inactivo: no aparece en el bot y no se cobra. Su historial está guardado.',
    ].join('\n'),

  botonInactivar: '⛔ Inactivar',
  botonCancelarInactivacion: '↩️ Seguir activo',
  botonActivar: '✅ Activar',
  botonLista: '◀ Lista',
  botonListo: '👌 Listo',

  activado: (nombre: string) =>
    `✅ ${nombre} quedó activo desde hoy. Cuenta para la factura de este mes.`,
  inactivacionProgramada: (nombre: string, hasta: string) =>
    `⏳ ${nombre} sigue activo hasta el ${describirFecha(hasta)} (ese mes ya cuenta para la factura). Desde el día siguiente queda inactivo.\n\nSi cambias de opinión antes, tócalo y elige "Seguir activo".`,
  inactivacionCancelada: (nombre: string) => `↩️ Listo: ${nombre} sigue activo.`,
  sinCambios: (nombre: string) => `${nombre} ya estaba así; no cambié nada.`,
  noEncontrado: () => 'No encontré a ese niño en la academia.',
  fin: () => '👌 Listo.',
};
