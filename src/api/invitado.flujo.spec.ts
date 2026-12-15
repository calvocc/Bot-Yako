import { enlaceInvitado, fechaCortaIso } from './invitado.flujo';

describe('invitado.flujo helpers', () => {
  it('arma la URL del enlace quitando barras finales', () => {
    expect(enlaceInvitado('https://panel.yako.co/', 'tok_123')).toBe(
      'https://panel.yako.co/invitado?token=tok_123',
    );
    expect(enlaceInvitado(undefined, 'tok_123')).toBeUndefined();
    expect(enlaceInvitado('   ', 'tok_123')).toBeUndefined();
  });

  it('formatea fechas ISO como DD/MM/YYYY', () => {
    expect(fechaCortaIso('2026-12-20T15:30:00.000Z')).toBe('20/12/2026');
  });
});
