import { estadoDeFamiliar } from './familiares-invitados.service';

const AHORA = new Date('2026-12-22T15:00:00Z');
const dias = (n: number) => new Date(AHORA.getTime() + n * 24 * 60 * 60 * 1000);

const base = {
  canjeadoEn: null,
  enlaceVenceEn: dias(3),
  sesionVenceEn: null,
  revocadoEn: null,
  responde: true,
};
const dentro = { ...base, canjeadoEn: dias(-1), sesionVenceEn: dias(89) };

describe('estadoDeFamiliar', () => {
  it.each([
    ['sin_abrir', base],
    ['vencido', { ...base, enlaceVenceEn: AHORA }],
    ['vencido', { ...base, responde: false }],
    ['activo', dentro],
    // El vencimiento del enlace ya no importa una vez que entró.
    ['activo', { ...dentro, enlaceVenceEn: dias(-1) }],
    ['desconectado', { ...dentro, sesionVenceEn: null }],
    ['desconectado', { ...dentro, sesionVenceEn: AHORA }],
    ['desconectado', { ...dentro, responde: false }],
    ['retirado_academia', { ...dentro, revocadoEn: dias(-1) }],
  ])('%s', (esperado, fila) => {
    expect(estadoDeFamiliar(fila, AHORA)).toBe(esperado);
  });
});
