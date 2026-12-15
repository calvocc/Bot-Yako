import { enlaceInvitado, fechaCortaIso, recortarNombreBoton } from './invitado.flujo';

describe('invitado.flujo helpers', () => {
  it('arma la URL del enlace con fragmento #token y sin barras finales', () => {
    expect(enlaceInvitado('https://panel.yako.co/', 'tok_123')).toBe(
      'https://panel.yako.co/invitado#token=tok_123',
    );
    expect(enlaceInvitado(undefined, 'tok_123')).toBeUndefined();
    expect(enlaceInvitado('   ', 'tok_123')).toBeUndefined();
  });

  it('formatea fechas ISO en hora local de Colombia (UTC-5) como DD/MM/YYYY', () => {
    // 01:00 UTC del 17/12 corresponde a 20:00 del 16/12 en Colombia.
    expect(fechaCortaIso('2026-12-17T01:00:00.000Z')).toBe('16/12/2026');
    expect(fechaCortaIso('2026-12-20T15:30:00.000Z')).toBe('20/12/2026');
  });

  it('recorta nombres largos para botones móviles', () => {
    expect(recortarNombreBoton('Scout corto')).toBe('Scout corto');
    expect(recortarNombreBoton('Un nombre extremadamente largo para un botón de Telegram')).toBe(
      'Un nombre extremadamente la…',
    );
  });
});
