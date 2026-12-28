import { validarEnv } from './env.schema';

const base = {
  DATABASE_URL: 'postgres://yako:yako@localhost:5432/yako',
  REDIS_URL: 'redis://localhost:6379',
  TELEGRAM_BOT_TOKEN: '123:abc',
  TELEGRAM_WEBHOOK_SECRET: 'a'.repeat(32),
};

describe('validarEnv', () => {
  it('aplica los valores por defecto', () => {
    const env = validarEnv({ ...base });

    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(3000);
    expect(env.WHATSAPP_ENABLED).toBe(false);
  });

  it('falla si falta una variable obligatoria', () => {
    expect(() => validarEnv({ ...base, TELEGRAM_BOT_TOKEN: undefined })).toThrow(
      /TELEGRAM_BOT_TOKEN/,
    );
  });

  it('rechaza un secreto de webhook demasiado corto', () => {
    expect(() => validarEnv({ ...base, TELEGRAM_WEBHOOK_SECRET: 'corto' })).toThrow(
      /TELEGRAM_WEBHOOK_SECRET/,
    );
  });

  it('lee los paquetes de anuncios, y avisa si están mal escritos', () => {
    expect(validarEnv({ ...base }).WHATSAPP_PAQUETES_ANUNCIOS).toEqual([
      { nombre: 'Promesa', mensajes: 200, precio: 18_900 },
      { nombre: 'Talento', mensajes: 450, precio: 39_900 },
      { nombre: 'Crack', mensajes: 900, precio: 75_900 },
      { nombre: 'Estrella', mensajes: 1900, precio: 151_900 },
      { nombre: 'Leyenda', mensajes: 4200, precio: 319_900 },
    ]);
    const con = (texto: string) =>
      validarEnv({ ...base, WHATSAPP_PAQUETES_ANUNCIOS: texto }).WHATSAPP_PAQUETES_ANUNCIOS;
    expect(con('Plan B:300: 25000, Mini :100:12000')).toEqual([
      { nombre: 'Mini', mensajes: 100, precio: 12_000 },
      { nombre: 'Plan B', mensajes: 300, precio: 25_000 },
    ]);
    expect(() => con('200:20000')).toThrow(/WHATSAPP_PAQUETES_ANUNCIOS/);
    expect(() => con('Mini:200:20.000')).toThrow(/WHATSAPP_PAQUETES_ANUNCIOS/);
  });

  it('exige la configuracion completa si se enciende WhatsApp', () => {
    expect(() => validarEnv({ ...base, WHATSAPP_ENABLED: 'true' })).toThrow(/WHATSAPP_/);
  });

  it('trata una variable vacía como no configurada', () => {
    // dotenv convierte la línea `CLAVE=` en cadena vacía, y .env.example trae
    // varias así. Si `''` no pasara la validación, seguir el README
    // (cp .env.example .env) dejaría el proceso sin arrancar.
    const env = validarEnv({
      ...base,
      TELEGRAM_WEBHOOK_URL: '',
      REDIS_URL: '',
      WHATSAPP_PHONE_NUMBER_ID: '',
    });

    expect(env.TELEGRAM_WEBHOOK_URL).toBeUndefined();
    expect(env.REDIS_URL).toBeUndefined();
  });

  it('sigue rechazando una URL de webhook mal formada', () => {
    expect(() => validarEnv({ ...base, TELEGRAM_WEBHOOK_URL: 'no-es-una-url' })).toThrow(
      /TELEGRAM_WEBHOOK_URL/,
    );
  });

  it('acepta WhatsApp con la configuracion completa', () => {
    const env = validarEnv({
      ...base,
      WHATSAPP_ENABLED: 'true',
      WHATSAPP_PHONE_NUMBER_ID: '1',
      WHATSAPP_ACCESS_TOKEN: 'token',
      WHATSAPP_VERIFY_TOKEN: 'verify',
      WHATSAPP_APP_SECRET: 'secret',
      WHATSAPP_NUMERO: '573001234567',
    });

    expect(env.WHATSAPP_ENABLED).toBe(true);
  });

  it('aplica defaults y permite sobreescribir parámetros de aliados de torneos desde .env', () => {
    const porDefecto = validarEnv({ ...base });
    expect(porDefecto.TORNEO_PRECIO_ORGANIZADOR).toBe(150_000);
    expect(porDefecto.TORNEO_GRATIS_MIN_CLIENTES).toBe(5);
    expect(porDefecto.TORNEO_GRATIS_MIN_REFERIDAS).toBe(2);
    expect(porDefecto.TORNEO_CREDITOS_POR_REFERIDA).toBe(1);
    expect(porDefecto.TORNEO_CREDITOS_COSTO).toBe(2);
    expect(porDefecto.TORNEO_VENTANA_REFERIDOS_DIAS).toBe(90);

    const personalizado = validarEnv({
      ...base,
      TORNEO_PRECIO_ORGANIZADOR: '200000',
      TORNEO_GRATIS_MIN_CLIENTES: '8',
      TORNEO_VENTANA_REFERIDOS_DIAS: '60',
    });
    expect(personalizado.TORNEO_PRECIO_ORGANIZADOR).toBe(200_000);
    expect(personalizado.TORNEO_GRATIS_MIN_CLIENTES).toBe(8);
    expect(personalizado.TORNEO_VENTANA_REFERIDOS_DIAS).toBe(60);
  });
});
