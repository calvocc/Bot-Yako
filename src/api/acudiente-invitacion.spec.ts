import {
  enlaceAcudienteTelegram,
  estadoInvitacion,
  leerEnlaceAcudiente,
  mensajeInvitacion,
} from './acudiente-invitacion';

describe('invitación a un acudiente', () => {
  const ahora = new Date('2026-12-23T12:00:00Z');
  const base = {
    expiraEn: new Date('2026-12-30T12:00:00Z'),
    canjeadaEn: null,
    revocadaEn: null,
    rechazadaEn: null,
  };

  it('dice en qué va el enlace', () => {
    expect(estadoInvitacion(base, ahora)).toBe('vigente');
    expect(estadoInvitacion({ ...base, expiraEn: ahora }, ahora)).toBe('vencida');
    expect(estadoInvitacion({ ...base, revocadaEn: ahora }, ahora)).toBe('anulada');
    expect(estadoInvitacion({ ...base, revocadaEn: ahora, rechazadaEn: ahora }, ahora)).toBe(
      'rechazada',
    );
    expect(estadoInvitacion({ ...base, canjeadaEn: ahora, expiraEn: ahora }, ahora)).toBe('usada');
  });

  it('el enlace de Telegram va y vuelve con los dos códigos', () => {
    const enlace = enlaceAcudienteTelegram('YAKO-K7P4QX', 'ABCD2345', 'YakoBot');
    expect(enlace).toBe('https://t.me/YakoBot?start=acu_K7P4QX_ABCD2345');
    expect(leerEnlaceAcudiente('acu_K7P4QX_ABCD2345')).toEqual({
      codigoAcudiente: 'YAKO-K7P4QX',
      codigoIngreso: 'ABCD2345',
    });
    expect(enlaceAcudienteTelegram('YAKO-K7P4QX', null, 'YakoBot')).toBe(
      'https://t.me/YakoBot?start=acu_K7P4QX',
    );
    expect(leerEnlaceAcudiente('acu_k7p4qx')).toEqual({
      codigoAcudiente: 'YAKO-K7P4QX',
      codigoIngreso: '',
    });
    expect(leerEnlaceAcudiente('inv_K7P4QX')).toBeNull();
    expect(leerEnlaceAcudiente('acu_corto')).toBeNull();
  });

  it('el mensaje usa solo los nombres de pila', () => {
    expect(
      mensajeInvitacion({
        acudiente: 'Carlos Herrera',
        academia: 'Semillas FC',
        nino: 'Tomás Herrera',
      }),
    ).toBe(
      'Hola, Carlos. Semillas FC te invita a seguir a Tomás en Yako: partidos, asistencia y pagos. Entra aquí:',
    );
  });
});
