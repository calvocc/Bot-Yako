import { clasificarInvitacion, inscripcionActiva } from './invitaciones-academia';

describe('clasificarInvitacion', () => {
  const sinEquipo = { estado: 'pendiente' as const, equipoId: null };
  const conEquipo = { estado: 'confirmada' as const, equipoId: 'e1' };

  it('pide responder mientras no la acepta', () => {
    expect(clasificarInvitacion('enviada', [sinEquipo])).toBe('responder');
    expect(clasificarInvitacion('vista', [conEquipo])).toBe('responder');
    expect(clasificarInvitacion('vista', [])).toBe('responder');
  });

  it('pide elegir equipos si aceptó y falta uno en una categoría activa', () => {
    expect(clasificarInvitacion('aceptada', [conEquipo, sinEquipo])).toBe('elegir_equipos');
  });

  it('no pide nada si aceptó con todos sus equipos', () => {
    expect(clasificarInvitacion('aceptada', [conEquipo])).toBeNull();
  });

  it('ignora las categorías que ya no juega', () => {
    expect(
      clasificarInvitacion('aceptada', [conEquipo, { estado: 'no_participa', equipoId: null }]),
    ).toBeNull();
    expect(clasificarInvitacion('aceptada', [{ estado: 'retirada', equipoId: null }])).toBeNull();
  });

  it('no pide nada si la rechazó', () => {
    expect(clasificarInvitacion('rechazada', [sinEquipo])).toBeNull();
  });
});

describe('inscripcionActiva', () => {
  it('solo cuenta pendientes y confirmadas', () => {
    expect(inscripcionActiva('pendiente')).toBe(true);
    expect(inscripcionActiva('confirmada')).toBe(true);
    expect(inscripcionActiva('no_participa')).toBe(false);
    expect(inscripcionActiva('retirada')).toBe(false);
    expect(inscripcionActiva('descalificada')).toBe(false);
  });
});
