import { celularWhatsapp, compartirInvitacion, textoInvitacion } from './compartir';

const datos = {
  torneo: 'Copa Norte 2027',
  descripcion: 'Torneo de integración.',
  fechaInicio: '2027-02-13',
  fechaFin: '2027-04-03',
  sedes: ['Unidad Deportiva Norte'],
  premiacion: 'Trofeo y medallas',
  instruccionesPago: 'Transferencia a la cuenta de la academia',
  equipo: 'Halcones FC',
  contacto: 'Pedro',
  categorias: [
    { nombre: 'Sub-9', valorInscripcion: 150000 },
    { nombre: 'Sub-11', valorInscripcion: 0 },
  ],
  enlace: 'https://panel.yako.co/torneos/invitacion/abc',
};

describe('invitación para compartir', () => {
  it('lleva todo lo del paso 1 y el enlace personal', () => {
    const t = textoInvitacion(datos);
    expect(t).toContain('Hola, Pedro.');
    expect(t).toContain('Halcones FC está invitado al torneo *Copa Norte 2027*.');
    expect(t).toContain('Del 13 de febrero de 2027 al 3 de abril de 2027');
    expect(t).toContain('Sub-9 ($150.000), Sub-11');
    expect(t).toContain('Trofeo y medallas');
    expect(t).toContain('Pago de la inscripción: Transferencia');
    expect(t.trim().endsWith(datos.enlace)).toBe(true);
  });

  it('sin fechas ni contacto, saluda y omite las líneas vacías', () => {
    const t = textoInvitacion({
      ...datos,
      contacto: null,
      fechaInicio: null,
      fechaFin: null,
      sedes: [],
    });
    expect(t.startsWith('Hola.\n')).toBe(true);
    expect(t).not.toContain('📅');
    expect(t).not.toContain('📍');
  });

  it('arma los enlaces de WhatsApp y correo', () => {
    const c = compartirInvitacion(datos, '300 123 4567', 'pedro@example.com');
    expect(c.whatsapp.startsWith('https://wa.me/573001234567?text=')).toBe(true);
    expect(decodeURIComponent(c.whatsapp.split('text=')[1])).toBe(c.texto);
    expect(c.correo).toContain('subject=Invitaci%C3%B3n%20al%20torneo%20Copa%20Norte%202027');
    // En el correo no van los asteriscos de negrita de WhatsApp.
    expect(decodeURIComponent(c.correo.split('body=')[1])).not.toContain('*');
  });

  it('normaliza el celular', () => {
    expect(celularWhatsapp('300-123-4567')).toBe('573001234567');
    expect(celularWhatsapp('+57 300 123 4567')).toBe('573001234567');
    expect(celularWhatsapp(null)).toBe('');
  });
});
