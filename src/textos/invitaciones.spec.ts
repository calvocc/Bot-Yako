import { textos } from './invitaciones';

describe('invitaciones.invitar.codigoGenerado', () => {
  it('incluye el equipo, el rol, la vigencia y el código', () => {
    const texto = textos.invitar.codigoGenerado({
      equipo: 'Sub-11',
      rol: 'Editor',
      dias: 7,
      etiquetaUsos: '1 uso',
      codigo: 'YAKO-X7F2A',
    });

    expect(texto).toContain('Código para *Sub-11* — Editor');
    expect(texto).toContain('Válido 7 días · 1 uso');
    expect(texto).toContain('YAKO-X7F2A');
    expect(texto).not.toContain('comparte este enlace');
  });

  it('agrega el enlace cuando lo hay', () => {
    const texto = textos.invitar.codigoGenerado({
      equipo: 'Sub-11',
      rol: 'Viewer',
      dias: 30,
      etiquetaUsos: 'todo el grupo',
      codigo: 'YAKO-X7F2A',
      enlace: 'https://t.me/YakoBot?start=inv_x7f2a',
    });

    expect(texto).toContain('comparte este enlace:');
    expect(texto).toContain('https://t.me/YakoBot?start=inv_x7f2a');
  });
});

describe('invitaciones.canje', () => {
  it('ok incluye el rol y el equipo', () => {
    expect(textos.canje.ok('Editor', 'Sub-11')).toContain('Editor');
    expect(textos.canje.ok('Editor', 'Sub-11')).toContain('"Sub-11"');
  });

  it('yaEraMiembro incluye el rol y el equipo', () => {
    const texto = textos.canje.yaEraMiembro('Admin', 'Sub-11');

    expect(texto).toContain('Ya eras Admin en "Sub-11"');
  });
});

describe('invitaciones.invitado', () => {
  it('muestra token cuando no hay enlace web y enlace cuando sí existe', () => {
    const sinEnlace = textos.invitado.enlaceCreado({
      equipo: 'Sub-11',
      nombre: 'Scout',
      dias: 1,
      venceFecha: '20/12/2026',
      token: 'abc123',
    });
    expect(sinEnlace).toContain('1 día');
    expect(sinEnlace).toContain('Token de acceso temporal:');
    expect(sinEnlace).toContain('abc123');

    const conEnlace = textos.invitado.enlaceCreado({
      equipo: 'Sub-11',
      nombre: 'Scout',
      dias: 5,
      venceFecha: '24/12/2026',
      token: 'abc123',
      enlace: 'https://panel.yako.co/invitado?token=abc123',
    });
    expect(conEnlace).toContain('5 días');
    expect(conEnlace).toContain('https://panel.yako.co/invitado?token=abc123');
    expect(conEnlace).not.toContain('Token de acceso temporal:');
  });
});
