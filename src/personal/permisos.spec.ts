import {
  PERFILES_PERSONAL,
  PERMISOS_MODULO,
  permisosDeFicha,
  dejariaSinAdministradorActivo,
  normalizarPermisos,
  permisosPorRolHeredado,
  rolEfectivoDePersonal,
  rolParaEquipoAsignado,
} from './permisos';

describe('permisos de personal (dominio puro)', () => {
  it('normaliza duplicados, descarta inválidos y agrega dependencias lógicas', () => {
    expect(
      normalizarPermisos(['equipos_editar', 'ninos_editar', 'invalido', 'equipos_editar']),
    ).toEqual(['equipos_ver', 'equipos_editar', 'ninos_ver', 'ninos_editar']);
  });

  it('asigna permisos retrocompatibles para roles heredados de usuarios_equipos', () => {
    expect(permisosPorRolHeredado('admin')).toEqual([...PERMISOS_MODULO]);
    expect(permisosPorRolHeredado('editor')).toEqual([
      'equipos_ver',
      'equipos_editar',
      'campeonatos',
    ]);
    expect(permisosPorRolHeredado('viewer')).toEqual(['equipos_ver']);
  });

  it('mantiene coherentes los 5 perfiles predefinidos', () => {
    expect(PERFILES_PERSONAL.map((p) => p.id)).toEqual([
      'director',
      'coordinador',
      'administrativo',
      'entrenador',
      'auxiliar',
    ]);
    for (const perfil of PERFILES_PERSONAL) {
      expect(normalizarPermisos(perfil.permisos)).toEqual(perfil.permisos);
    }
  });

  it('protege al último administrador activo con personal_gestionar', () => {
    const lista = [
      { id: 'u1', estado: 'activo' as const, permisos: [...PERMISOS_MODULO] },
      { id: 'u2', estado: 'activo' as const, permisos: ['equipos_ver', 'equipos_editar'] as const },
      { id: 'u3', estado: 'pendiente' as const, permisos: [...PERMISOS_MODULO] },
    ];

    // Suspender o quitar personal_gestionar al único admin activo bloquea
    expect(dejariaSinAdministradorActivo(lista, 'u1', 'suspendido')).toBe(true);
    expect(dejariaSinAdministradorActivo(lista, 'u1', null)).toBe(true);
    expect(dejariaSinAdministradorActivo(lista, 'u1', 'activo', ['equipos_ver'])).toBe(true);

    // Un pendiente con personal_gestionar NO cuenta como admin activo
    expect(dejariaSinAdministradorActivo(lista, 'u2', 'suspendido')).toBe(false);

    // Si hay otro admin activo, sí permite suspender o degradar a u1
    const conDosAdmins = [
      ...lista,
      { id: 'u4', estado: 'activo' as const, permisos: ['personal_gestionar'] as const },
    ];
    expect(dejariaSinAdministradorActivo(conDosAdmins, 'u1', 'suspendido')).toBe(false);
  });

  it('deriva rol efectivo y rol por equipo asignado sin elevar privilegios', () => {
    expect(rolEfectivoDePersonal('admin', PERMISOS_MODULO, true)).toBe('admin');
    expect(rolEfectivoDePersonal('editor', ['equipos_ver', 'equipos_editar'], false)).toBe(
      'editor',
    );
    expect(rolEfectivoDePersonal('viewer', ['cobros_cartera'], true)).toBe('viewer');

    expect(rolParaEquipoAsignado('editor', ['equipos_ver'], 'editor')).toBe('viewer');
    expect(rolParaEquipoAsignado('editor', ['equipos_ver', 'equipos_editar'], 'editor')).toBe(
      'editor',
    );
    expect(rolParaEquipoAsignado('admin', PERMISOS_MODULO, 'viewer')).toBe('admin');
  });

  it('quien administra siempre puede enviar anuncios; los demás, si se lo dieron', () => {
    const viejos = PERMISOS_MODULO.filter((p) => p !== 'anuncios_enviar');
    const ficha = { rolBase: 'admin' as const, permisos: viejos, todosLosEquipos: true };
    expect(permisosDeFicha(ficha)).toEqual([...PERMISOS_MODULO]);
    expect(permisosDeFicha({ ...ficha, rolBase: 'editor' })).toEqual(viejos);
    expect(permisosDeFicha({ ...ficha, permisos: null })).toEqual([]);
  });
});
