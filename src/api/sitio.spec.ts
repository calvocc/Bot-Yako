import { normalizarWhatsapp } from './sitio.dto';
import { redactar } from './sitio.service';

describe('Solicitudes de la página', () => {
  it.each([
    ['300 123 45 67', '573001234567'],
    ['+57 (300) 123-4567', '573001234567'],
    ['0034 612 345 678', '34612345678'],
    ['mi número', 'mi número'],
  ])('normaliza %s', (entrada, salida) => expect(normalizarWhatsapp(entrada)).toBe(salida));

  it('redacta el correo según lo que pide', () => {
    const base = { organizacion: 'Copa Norte', nombre: 'Ana', whatsapp: '573001234567' };
    expect(redactar({ ...base, tipo: 'torneo', cantidad: 16 })).toEqual({
      asunto: 'Quiere organizar un torneo: Copa Norte',
      texto: 'Torneo: Copa Norte\nNombre: Ana\nWhatsApp: https://wa.me/573001234567\nEquipos: 16',
    });
    expect(redactar({ ...base, tipo: 'academia', cantidad: null }).texto).not.toContain('Niños');
  });
});
