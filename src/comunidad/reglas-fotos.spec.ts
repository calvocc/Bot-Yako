import {
  calcularEvidenciaHasta,
  esFotoVisibleParaAudiencia,
  evaluarReincidencia,
  puedeStaffSubirFotoEnEquipo,
  puedeSubirFotoEnEstadoPartido,
  textoAvisoRetiroAutor,
} from './reglas-fotos';

describe('reglas-fotos (Comunidad Entrega 2)', () => {
  describe('puedeSubirFotoEnEstadoPartido', () => {
    it('permite solo partidos en curso o cerrados, nunca pendientes', () => {
      expect(puedeSubirFotoEnEstadoPartido('en_progreso')).toBe(true);
      expect(puedeSubirFotoEnEstadoPartido('cerrado')).toBe(true);
      expect(puedeSubirFotoEnEstadoPartido('pendiente')).toBe(false);
      expect(puedeSubirFotoEnEstadoPartido('cancelado')).toBe(false);
    });
  });

  describe('evaluarReincidencia', () => {
    const base = new Date('2026-12-01T12:00:00Z');

    it('sin fotos retiradas permite subir sin sanciones', () => {
      const res = evaluarReincidencia([], base);
      expect(res.nivel).toBe(0);
      expect(res.puedeSubir).toBe(true);
      expect(res.bloqueadoPermanente).toBe(false);
    });

    it('1.ª foto retirada: llamado de atención pero sigue pudiendo subir', () => {
      const res = evaluarReincidencia([{ retiradaEn: base }], base);
      expect(res.nivel).toBe(1);
      expect(res.puedeSubir).toBe(true);
      expect(res.suspendidoHasta).toBeNull();
    });

    it('2.ª foto retirada: bloquea durante 30 días y habilita al cumplirse', () => {
      const retiradas = [
        { retiradaEn: new Date('2026-11-10T10:00:00Z') },
        { retiradaEn: new Date('2026-12-01T12:00:00Z') },
      ];

      const dia15 = evaluarReincidencia(retiradas, new Date('2026-12-16T12:00:00Z'));
      expect(dia15.nivel).toBe(2);
      expect(dia15.puedeSubir).toBe(false);
      expect(dia15.suspendidoHasta?.toISOString()).toBe('2026-12-31T12:00:00.000Z');
      expect(dia15.motivoBloqueo).toContain('30 días');

      const dia31 = evaluarReincidencia(retiradas, new Date('2027-01-01T12:00:00Z'));
      expect(dia31.nivel).toBe(2);
      expect(dia31.puedeSubir).toBe(true);
      expect(dia31.suspendidoHasta).toBeNull();
    });

    it('3.ª foto retirada o más: pierde el permiso de forma permanente', () => {
      const retiradas = [
        { retiradaEn: new Date('2026-09-01T10:00:00Z') },
        { retiradaEn: new Date('2026-10-01T10:00:00Z') },
        { retiradaEn: new Date('2026-11-01T10:00:00Z') },
      ];

      const res = evaluarReincidencia(retiradas, new Date('2027-06-01T10:00:00Z'));
      expect(res.nivel).toBe(3);
      expect(res.puedeSubir).toBe(false);
      expect(res.bloqueadoPermanente).toBe(true);
    });
  });

  describe('esFotoVisibleParaAudiencia', () => {
    it('exige estado visible y autorización foto_comunidad de todos los niños marcados', () => {
      const aut = new Set(['p1', 'p2']);

      expect(
        esFotoVisibleParaAudiencia({ estado: 'visible', personasIds: ['p1', 'p2'] }, aut),
      ).toBe(true);
      expect(esFotoVisibleParaAudiencia({ estado: 'visible', personasIds: [] }, aut)).toBe(true);
      expect(
        esFotoVisibleParaAudiencia({ estado: 'visible', personasIds: ['p1', 'p3'] }, aut),
      ).toBe(false);
      expect(esFotoVisibleParaAudiencia({ estado: 'en_revision', personasIds: ['p1'] }, aut)).toBe(
        false,
      );
      expect(esFotoVisibleParaAudiencia({ estado: 'retirada', personasIds: ['p1'] }, aut)).toBe(
        false,
      );
    });
  });

  describe('puedeStaffSubirFotoEnEquipo', () => {
    it('permite solo a entrenadores asignados al equipo con equipos_editar (no academia global ni auxiliar)', () => {
      expect(
        puedeStaffSubirFotoEnEquipo({
          permisos: ['equipos_ver', 'equipos_editar'],
          rolPorEquipo: { eq1: 'editor' },
          equipoId: 'eq1',
        }),
      ).toBe(true);

      // Director con todosLosEquipos pero sin asignación como entrenador a eq1: Academia no sube fotos
      expect(
        puedeStaffSubirFotoEnEquipo({
          permisos: ['equipos_ver', 'equipos_editar', 'personal_gestionar'],
          rolPorEquipo: {},
          equipoId: 'eq1',
        }),
      ).toBe(false);

      // Auxiliar / viewer asignado al equipo
      expect(
        puedeStaffSubirFotoEnEquipo({
          permisos: ['equipos_ver'],
          rolPorEquipo: { eq1: 'viewer' },
          equipoId: 'eq1',
        }),
      ).toBe(false);

      // Tesorero sin equipos_editar
      expect(
        puedeStaffSubirFotoEnEquipo({
          permisos: ['ninos_ver', 'cobros_cartera'],
          rolPorEquipo: { eq1: 'editor' },
          equipoId: 'eq1',
        }),
      ).toBe(false);
    });
  });

  describe('evidencia y avisos', () => {
    it('calcula fecha de retención configurable y arma textos de sanción por nivel', () => {
      const base = new Date('2026-12-01T00:00:00Z');
      expect(calcularEvidenciaHasta(base, 90).toISOString().slice(0, 10)).toBe('2027-03-01');

      const aviso1 = textoAvisoRetiroAutor({
        motivo: 'mi_hijo_no_deberia_aparecer',
        notaAcademia: 'Aparecía un niño sin permiso',
        reincidencia: evaluarReincidencia([{ retiradaEn: base }], base),
      });
      expect(aviso1).toContain('primer llamado de atención');
      expect(aviso1).toContain('Mi hijo no debería aparecer');

      const aviso2 = textoAvisoRetiroAutor({
        motivo: 'inadecuada',
        notaAcademia: null,
        reincidencia: evaluarReincidencia([{ retiradaEn: base }, { retiradaEn: base }], base),
      });
      expect(aviso2).toContain('suspendido por 30 días');

      const aviso3 = textoAvisoRetiroAutor({
        motivo: 'ofensiva',
        notaAcademia: null,
        reincidencia: evaluarReincidencia(
          [{ retiradaEn: base }, { retiradaEn: base }, { retiradaEn: base }],
          base,
        ),
      });
      expect(aviso3).toContain('perdido el permiso');
    });
  });
});
