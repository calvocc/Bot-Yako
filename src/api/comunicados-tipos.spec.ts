import { PLANTILLAS, textoDePlantilla } from '../channels/whatsapp/plantillas';
import { tipoComunicadoEnum } from '../db/schema';
import {
  aLas,
  cuerpoGeneral,
  type DatosComunicado,
  leerDatos,
  parametrosDe,
  type TipoComunicado,
  tituloDe,
} from './comunicados-tipos';

const HOY = '2026-12-28';
const partidoId = '3b7e1c2a-5d4f-4a6b-8c9d-0e1f2a3b4c5d';
const BUENOS: Record<TipoComunicado, object> = {
  cambio: { fecha: '2027-01-09', hora: '10:00', lugar: 'Cancha El Tunal', motivo: 'por lluvia' },
  cancelado: { fecha: '2027-01-09', motivo: 'por festivo' },
  citacion: {
    partidoId,
    hora: '09:00',
    llegada: '08:15',
    lugar: 'Sede Norte',
    uniforme: 'de local',
  },
  aplazado: { partidoId, cambio: 'se canceló', motivo: 'por lluvia' },
  reunion: { fecha: '2027-01-13', hora: '13:00', lugar: 'Sede Norte', tema: 'próximo torneo' },
  receso: { desde: '2027-03-22', vuelven: '2027-03-29', motivo: 'por Semana Santa' },
  documento: { documento: 'ficha médica', fecha: '2027-01-20' },
  torneo: {
    torneo: 'Copa Norte 2027',
    desde: '2027-02-06',
    hasta: '2027-03-28',
    lugar: 'Cancha El Tunal',
    inscripcion: 80_000,
  },
  entrega: { entrega: 'carné', fecha: '2027-01-16', hora: '09:00', lugar: 'Sede Norte' },
};

const leer = (tipo: TipoComunicado, cambios: object = {}): DatosComunicado => {
  const r = leerDatos(tipo, { ...BUENOS[tipo], ...cambios }, HOY);
  if ('error' in r) throw new Error(r.error);
  return {
    ...r.entrada,
    partido: 'Semillas FC vs. Tigres, sábado 9 de enero',
  } as DatosComunicado;
};
const error = (tipo: TipoComunicado, cambios: object) => {
  const r = leerDatos(tipo, { ...BUENOS[tipo], ...cambios }, HOY);
  return 'error' in r ? r.error : null;
};
const porWhatsapp = (d: DatosComunicado, ninos = 'Tomás') =>
  textoDePlantilla(`comunicado_${d.tipo}`, parametrosDe(d, ninos, 'Semillas FC'));

describe('los comunicados preestablecidos', () => {
  it.each(tipoComunicadoEnum.enumValues)('%s llena todos los datos de su plantilla', (tipo) => {
    const d = leer(tipo);
    expect(parametrosDe(d, 'Tomás', 'Semillas FC')).toHaveLength(
      PLANTILLAS[`comunicado_${tipo}`].ejemplo.length,
    );
    for (const texto of [porWhatsapp(d), cuerpoGeneral(d, 'Semillas FC')]) {
      expect(texto).not.toMatch(/undefined|\{\{|\.\.|\s{2}/);
    }
    // El que ven todos no nombra a ningún niño.
    expect(cuerpoGeneral(d, 'Semillas FC')).not.toContain('Tomás');
    expect(porWhatsapp(d)).toContain('Tomás');
  });

  it('dicen lo que se aprobó', () => {
    expect(porWhatsapp(leer('torneo'))).toBe(
      'El equipo de Tomás en Semillas FC va a jugar un torneo: Copa Norte 2027, del sábado 6 de febrero al domingo 28 de marzo, en Cancha El Tunal. Inscripción por niño: $ 80.000.',
    );
    expect(porWhatsapp(leer('torneo', { hasta: '2027-02-06', inscripcion: 0 }))).toContain(
      'Copa Norte 2027, el sábado 6 de febrero, en Cancha El Tunal. Inscripción por niño: sin costo.',
    );
    expect(porWhatsapp(leer('citacion'), 'Tomás y Sara')).toBe(
      'El equipo de Tomás y Sara tiene partido: Semillas FC vs. Tigres, sábado 9 de enero, a las 9:00 a. m., en Sede Norte. Debe llegar a las 8:15 a. m. con uniforme de local.',
    );
    expect(porWhatsapp(leer('entrega'))).toBe(
      'El carné de Tomás en Semillas FC está listo. Recógelo el sábado 16 de enero a las 9:00 a. m., en Sede Norte.',
    );
    expect(tituloDe(leer('aplazado'))).toBe('Partido cancelado');
    expect([aLas('00:05'), aLas('12:00'), aLas('13:30')]).toEqual([
      'a las 12:05 a. m.',
      'a las 12:00 p. m.',
      'a la 1:30 p. m.',
    ]);
  });

  it('no dejan colar un enlace, un teléfono ni otro texto', () => {
    for (const lugar of ['Mira www.promo.com', 'Escribe al 300 123 4567', 'a@b.co', 'x'.repeat(61)])
      expect([lugar, error('cambio', { lugar })]).toEqual([lugar, expect.any(String)]);
    expect(error('cambio', { motivo: 'Matrículas con descuento' })).toBe(
      'Escoge el motivo de la lista',
    );
    expect(error('cambio', { lugar: ' ' })).toBe('Falta el lugar');
    expect(leer('cambio', { lugar: '  Cancha  Calle 80 # 12-30. ' })).toMatchObject({
      lugar: 'Cancha Calle 80 # 12-30',
    });
  });

  it('revisan las fechas y las horas', () => {
    expect(error('cambio', { fecha: HOY })).toBeNull();
    for (const fecha of ['2026-12-27', '2027-02-30', '2028-02-01', '9 de enero'])
      expect([fecha, error('cambio', { fecha })]).toEqual([fecha, expect.stringContaining('hoy')]);
    expect(error('cambio', { hora: '25:00' })).toContain('18:30');
    expect(error('receso', { vuelven: '2027-03-22' })).toContain('regreso');
    expect(error('torneo', { hasta: '2027-02-05' })).toContain('termina antes');
    expect(error('citacion', { llegada: '09:30' })).toContain('antes');
    expect(error('torneo', { inscripcion: -1 })).toContain('negativo');
  });
});
