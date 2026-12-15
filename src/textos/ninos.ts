import { describirFecha } from '../partidos/fechas';

/** Textos de `/ninos`: activar e inactivar niños en la academia. */
export const textos = {
  accion: 'activar o inactivar niños',
  preguntaAcademia: '¿En cuál academia?',
  sinNinos: (academia: string) =>
    `${academia} todavía no tiene niños. Cárgalos en un equipo con /plantilla.`,

  resumen: (
    academia: string,
    activos: number,
    programados: number,
    inactivos: number,
    duplicados = 0,
  ) =>
    [
      `👥 Niños de ${academia}`,
      '',
      `✅ Activos: ${activos}`,
      ...(programados > 0 ? [`⏳ De esos, se inactivan al cierre del mes: ${programados}`] : []),
      `⛔ Inactivos: ${inactivos}`,
      ...(duplicados > 0
        ? [`🔀 Posibles duplicados: ${duplicados} (puedes fusionarlos abajo)`]
        : []),
      '',
      'Los niños activos de cada mes son los que se cobran. Toca uno para cambiarlo:',
    ].join('\n'),

  pagina: (actual: number, total: number) => `Página ${actual} de ${total}.`,
  sinEquipo: 'sin equipo',
  botonAnteriores: '◀ Anteriores',
  botonSiguientes: 'Siguientes ▶',
  botonDuplicados: (cantidad: number) => `🔀 Duplicados (${cantidad})`,
  botonFusionar: '🔀 Fusionar duplicado',

  icono: (estado: string, programado: boolean) =>
    programado ? '⏳' : estado === 'activo' ? '✅' : '⛔',

  detalle: (
    nombre: string,
    estado: string,
    programadoPara: string | null,
    equipos: readonly string[],
    fechaNacimiento?: string | null,
  ) =>
    [
      `👤 ${nombre}`,
      ...(fechaNacimiento ? [`🎂 ${describirFecha(fechaNacimiento)}`] : []),
      equipos.length > 0 ? `🏷️ ${equipos.join(', ')}` : '🏷️ Sin equipo',
      '',
      programadoPara
        ? `⏳ Activo hasta el ${describirFecha(programadoPara)}. Desde el día siguiente queda inactivo y ya no se cobra.`
        : estado === 'activo'
          ? '✅ Activo: aparece en asistencia, partidos y reportes, y cuenta para la factura del mes.'
          : '⛔ Inactivo: no aparece en el bot y no se cobra. Su historial está guardado.',
    ].join('\n'),

  listaDuplicados: (
    academia: string,
    pares: readonly {
      nombre: string;
      equiposPrimero: readonly string[];
      equiposSegundo: readonly string[];
      fechaNacimiento: string | null;
      coincidencia: 'nombre_y_fecha' | 'solo_nombre';
    }[],
  ) =>
    [
      `🔀 Posibles duplicados en ${academia}`,
      '',
      ...pares.map((p, i) => {
        const marca = p.coincidencia === 'nombre_y_fecha' ? '🎯' : '❓';
        const eq1 = p.equiposPrimero.join(', ') || 'sin equipo';
        const eq2 = p.equiposSegundo.join(', ') || 'sin equipo';
        const detalleFecha =
          p.coincidencia === 'nombre_y_fecha' && p.fechaNacimiento
            ? ` (${describirFecha(p.fechaNacimiento)})`
            : '';
        return `${i + 1}. ${marca} ${p.nombre}${detalleFecha}: ${eq1} ↔ ${eq2}`;
      }),
      '',
      '🎯 = mismo nombre y fecha de nacimiento · ❓ = mismo nombre sin fecha en alguna ficha.',
      'Toca un par para revisar y fusionar:',
    ].join('\n'),

  sinDuplicados: (academia: string) => `✅ No encontré posibles duplicados en ${academia}.`,

  confirmarFusion: (
    primero: {
      nombre: string;
      estado: string;
      equipos: readonly string[];
      fechaNacimiento: string | null;
    },
    segundo: {
      nombre: string;
      estado: string;
      equipos: readonly string[];
      fechaNacimiento: string | null;
    },
    coincidencia: 'nombre_y_fecha' | 'solo_nombre',
  ) => {
    const describirFicha = (
      numero: number,
      f: {
        nombre: string;
        estado: string;
        equipos: readonly string[];
        fechaNacimiento: string | null;
      },
    ) => {
      const eqs = f.equipos.join(', ') || 'sin equipo';
      const fecha = f.fechaNacimiento ? ` · 🎂 ${describirFecha(f.fechaNacimiento)}` : '';
      return `${numero}. ${f.nombre} (${f.estado} · ${eqs}${fecha})`;
    };

    return [
      '🔀 Fusionar fichas duplicadas',
      coincidencia === 'nombre_y_fecha'
        ? '🎯 Coinciden en nombre y fecha de nacimiento.'
        : '❓ Coinciden en nombre (revisa que sean el mismo niño antes de fusionar).',
      '',
      describirFicha(1, primero),
      describirFicha(2, segundo),
      '',
      'Se conservará el historial de partidos, asistencia, papás vinculados y cobros en un solo niño (un solo cobro). La ficha duplicada quedará archivada.',
      '',
      '¿Cuál ficha quieres conservar como principal?',
    ].join('\n');
  },

  botonConservarFicha: (numero: 1 | 2, nombre: string) => `✅ Conservar ${numero}: ${nombre}`,
  fusionado: (nombre: string) =>
    `✅ Listo: fusioné las dos fichas en ${nombre}. Ahora cuentan como un solo niño con todo su historial unido.`,
  fusionNoDisponible: () => 'No pude fusionar esas fichas (alguna ya fue archivada o no existe).',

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
