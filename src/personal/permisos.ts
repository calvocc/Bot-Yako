import type { Rol } from '../identidad/roles';

/**
 * Permisos granulares por módulo para el personal y staff de una academia.
 * Cada miembro puede personalizar exactamente qué módulos tiene habilitados.
 */
export const PERMISOS_MODULO = [
  'equipos_ver',
  'equipos_editar',
  'ninos_ver',
  'ninos_editar',
  'campeonatos',
  'retencion',
  'comunicados_enviar',
  'anuncios_enviar',
  'cobros_cartera',
  'facturacion_yako',
  'sedes_gestionar',
  'personal_gestionar',
  'pagos_personal',
  'ia_academia',
] as const;

export type PermisoModulo = (typeof PERMISOS_MODULO)[number];

export type EstadoPersonalAcademia = 'pendiente' | 'activo' | 'suspendido';

export const PERFILES_PERSONAL = [
  {
    id: 'director',
    nombre: 'Director',
    descripcion: 'Control total de la academia, finanzas, personal y todos los equipos.',
    rolBase: 'admin' as Rol,
    todosLosEquipos: true,
    permisos: [...PERMISOS_MODULO] as PermisoModulo[],
  },
  {
    id: 'coordinador',
    nombre: 'Coordinador deportivo',
    descripcion: 'Gestiona equipos, niños, campeonatos, retención, sedes y personal sin finanzas.',
    rolBase: 'editor' as Rol,
    todosLosEquipos: true,
    permisos: [
      'equipos_ver',
      'equipos_editar',
      'ninos_ver',
      'ninos_editar',
      'campeonatos',
      'retencion',
      'comunicados_enviar',
      'sedes_gestionar',
      'personal_gestionar',
    ] as PermisoModulo[],
  },
  {
    id: 'administrativo',
    nombre: 'Administrativo / Tesorero',
    descripcion:
      'Gestiona niños, cartera, cobros, pagos al personal, facturación Yako y comunicados.',
    rolBase: 'viewer' as Rol,
    todosLosEquipos: true,
    permisos: [
      'ninos_ver',
      'ninos_editar',
      'comunicados_enviar',
      'cobros_cartera',
      'facturacion_yako',
      'pagos_personal',
    ] as PermisoModulo[],
  },
  {
    id: 'entrenador',
    nombre: 'Entrenador',
    descripcion: 'Opera sus equipos asignados: entrenamientos, asistencia, partidos y campeonatos.',
    rolBase: 'editor' as Rol,
    todosLosEquipos: false,
    permisos: ['equipos_ver', 'equipos_editar', 'campeonatos'] as PermisoModulo[],
  },
  {
    id: 'auxiliar',
    nombre: 'Auxiliar / Consulta',
    descripcion: 'Solo lectura de sus equipos asignados (plantilla, estadísticas y asistencia).',
    rolBase: 'viewer' as Rol,
    todosLosEquipos: false,
    permisos: ['equipos_ver'] as PermisoModulo[],
  },
] as const;

const PERMISOS_SET = new Set<string>(PERMISOS_MODULO);

export function esPermisoModulo(valor: string): valor is PermisoModulo {
  return PERMISOS_SET.has(valor);
}

/**
 * Valida, deduplica y asegura dependencias lógicas entre permisos:
 * - `equipos_editar` implica `equipos_ver`.
 * - `ninos_editar` implica `ninos_ver`.
 * Devuelve los permisos en el orden canónico de `PERMISOS_MODULO`.
 */
export function normalizarPermisos(entrada: readonly string[]): PermisoModulo[] {
  const conjunto = new Set<PermisoModulo>();
  for (const item of entrada) {
    if (esPermisoModulo(item)) conjunto.add(item);
  }
  if (conjunto.has('equipos_editar')) conjunto.add('equipos_ver');
  if (conjunto.has('ninos_editar')) conjunto.add('ninos_ver');
  return PERMISOS_MODULO.filter((p) => conjunto.has(p));
}

/**
 * Los de una ficha guardada. Quien administra la academia siempre puede enviar
 * anuncios: las fichas anteriores a ese permiso no lo tienen escrito.
 */
export function permisosDeFicha(ficha: {
  rolBase: Rol;
  permisos: unknown;
  todosLosEquipos: boolean;
}): PermisoModulo[] {
  const permisos = normalizarPermisos(
    Array.isArray(ficha.permisos) ? (ficha.permisos as string[]) : [],
  );

  return rolEfectivoDePersonal(ficha.rolBase, permisos, ficha.todosLosEquipos) === 'admin'
    ? normalizarPermisos([...permisos, 'anuncios_enviar'])
    : permisos;
}

/**
 * Permisos derivados para usuarios existentes en `usuarios_equipos` que aún no
 * tienen una ficha explícita en `academia_personal` (regla §0: retrocompatibilidad).
 */
export function permisosPorRolHeredado(rol: Rol): PermisoModulo[] {
  switch (rol) {
    case 'admin':
      return [...PERMISOS_MODULO];
    case 'editor':
      return ['equipos_ver', 'equipos_editar', 'campeonatos'];
    case 'viewer':
      return ['equipos_ver'];
  }
}

/**
 * Deriva el rol de compatibilidad (`admin` / `editor` / `viewer`) a partir de
 * la matriz de permisos y el rol base elegido, para sesiones y bot.
 */
export function rolEfectivoDePersonal(
  rolBase: Rol,
  permisos: readonly PermisoModulo[],
  todosLosEquipos: boolean,
): Rol {
  if (rolBase === 'admin' && todosLosEquipos && permisos.includes('personal_gestionar')) {
    return 'admin';
  }
  if (rolBase === 'editor' || permisos.includes('equipos_editar')) {
    return 'editor';
  }
  return 'viewer';
}

export interface ResumenAdminMiembro {
  id: string;
  estado: EstadoPersonalAcademia;
  permisos: readonly PermisoModulo[];
}

/**
 * Protege a la academia de quedar sin ningún administrador activo con permiso
 * `personal_gestionar`. Devuelve `true` si aplicar el cambio dejaría 0 admins.
 */
export function dejariaSinAdministradorActivo(
  miembros: readonly ResumenAdminMiembro[],
  objetivoId: string,
  nuevoEstado: EstadoPersonalAcademia | null,
  nuevosPermisos?: readonly PermisoModulo[],
): boolean {
  let adminsRestantes = 0;
  for (const m of miembros) {
    const esObjetivo = m.id === objetivoId;
    const estado = esObjetivo ? nuevoEstado : m.estado;
    if (estado !== 'activo') continue;
    const permisos = esObjetivo && nuevosPermisos ? nuevosPermisos : m.permisos;
    if (permisos.includes('personal_gestionar')) {
      adminsRestantes += 1;
    }
  }
  return adminsRestantes === 0;
}

/**
 * Determina el rol en `usuarios_equipos` que corresponde sincronizar para cada
 * equipo asignado según la configuración del miembro.
 */
export function rolParaEquipoAsignado(
  rolBase: Rol,
  permisos: readonly PermisoModulo[],
  rolEquipoExplicito?: Rol | null,
): Rol {
  if (rolBase === 'admin') return 'admin';
  if (rolEquipoExplicito) {
    if (rolEquipoExplicito === 'editor' && !permisos.includes('equipos_editar')) {
      return 'viewer';
    }
    return rolEquipoExplicito;
  }
  return permisos.includes('equipos_editar') ? 'editor' : 'viewer';
}
