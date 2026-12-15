import {
  COOKIE_SESION,
  cookieBorrada,
  cookieSesion,
  debeRenovar,
  generarToken,
  hashToken,
  leerToken,
  vencimiento,
} from './sesion';

describe('sesión del panel', () => {
  it('el token es aleatorio, de 43 caracteres base64url', () => {
    const a = generarToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(generarToken()).not.toBe(a);
  });

  it('se guarda el hash, nunca el token', () => {
    const token = generarToken();
    expect(hashToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(token)).not.toContain(token);
    expect(hashToken(token)).toBe(hashToken(token));
  });

  it('vence a los 30 días la academia y a los 90 la familia', () => {
    const desde = new Date('2026-12-15T12:00:00Z');
    expect(vencimiento('academia', desde).toISOString()).toBe('2027-01-14T12:00:00.000Z');
    expect(vencimiento('familia', desde).toISOString()).toBe('2027-03-15T12:00:00.000Z');
  });

  it('se renueva una vez al día, no en cada pedido', () => {
    const uso = new Date('2026-12-15T12:00:00Z');
    expect(debeRenovar(uso, new Date('2026-12-15T20:00:00Z'))).toBe(false);
    expect(debeRenovar(uso, new Date('2026-12-16T12:00:00Z'))).toBe(true);
  });

  describe('leerToken', () => {
    const token = generarToken();

    it('lee el Bearer antes que la cookie', () => {
      expect(leerToken(`Bearer ${token}`, `${COOKIE_SESION}=${generarToken()}`)).toEqual({
        token,
        origen: 'bearer',
      });
    });

    it('lee la cookie entre otras', () => {
      expect(leerToken(undefined, `otra=1; ${COOKIE_SESION}=${token}; x=2`)).toEqual({
        token,
        origen: 'cookie',
      });
    });

    it('ignora formatos raros sin ir a la base', () => {
      expect(leerToken('Bearer corto', undefined)).toBeNull();
      expect(leerToken('Basic abc', `${COOKIE_SESION}=no valido`)).toBeNull();
      expect(leerToken(undefined, undefined)).toBeNull();
    });
  });

  it('la cookie es httpOnly, SameSite=Lax y Secure en producción', () => {
    const vence = new Date('2027-01-14T12:00:00Z');
    expect(cookieSesion('t', vence, true)).toBe(
      `${COOKIE_SESION}=t; Path=/; HttpOnly; SameSite=Lax; Expires=Thu, 14 Jan 2027 12:00:00 GMT; Secure`,
    );
    expect(cookieSesion('t', vence, false)).not.toContain('Secure');
    expect(cookieBorrada(true)).toContain('Expires=Thu, 01 Jan 1970');
  });
});
