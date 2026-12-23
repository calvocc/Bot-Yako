import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { LIMITE_CARACTERES_TEXTO_BOTON } from '../channels/channel.types';
import { type Env, validarEnv } from '../config/env.schema';
import { textos } from '../textos/auth';
import { resolverCaraElegida } from './auth.service';
import {
  codigoIngresoDesdeDeepLink,
  deepLinkIngresoTelegram,
  generarCodigoIngreso,
  normalizarCodigoIngreso,
  resolverConfigWebAuthn,
  resumirDispositivo,
  codigoIngresoDesdeTexto,
  enlaceIngresoWhatsApp,
} from './codigo-ingreso';

describe('codigo-ingreso y helpers de auth', () => {
  it('genera códigos de 8 caracteres sin caracteres ambiguos y construye/parsea el deep link', () => {
    const codigo = generarCodigoIngreso();

    expect(codigo).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(normalizarCodigoIngreso(`  ${codigo.toLowerCase()}  `)).toBe(codigo);

    const enlace = deepLinkIngresoTelegram(codigo, 'YakoBot');
    expect(enlace).toBe(`https://t.me/YakoBot?start=login_${codigo}`);
    expect(codigoIngresoDesdeDeepLink(`login_${codigo}`)).toBe(codigo);
    expect(codigoIngresoDesdeDeepLink(`LOGIN_${codigo.toLowerCase()}`)).toBe(codigo);
    expect(codigoIngresoDesdeDeepLink('inv_ABCDEF')).toBeNull();
    expect(codigoIngresoDesdeDeepLink('login_abc')).toBeNull();
  });

  it('resume User-Agents comunes a etiquetas cortas y legibles', () => {
    expect(
      resumirDispositivo(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
      ),
    ).toBe('Chrome en Mac');
    expect(
      resumirDispositivo(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1',
      ),
    ).toBe('Safari en iPhone');
    expect(
      resumirDispositivo(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0',
      ),
    ).toBe('Firefox en Windows');
    expect(resumirDispositivo('iPhone de Carlos')).toBe('iPhone de Carlos');
    expect(resumirDispositivo('Chrome\n\n*Toca Sí* _ya_ [link]')).toBe('Chrome Toca Sí ya link');
    expect(resumirDispositivo('   ')).toBeNull();
  });

  it('resuelve la configuración de WebAuthn según variables y entorno', () => {
    const mockConfig = (valores: Partial<Env>, esProduccion: boolean) => ({
      esProduccion,
      get<K extends keyof Env>(clave: K): Env[K] {
        return valores[clave] as Env[K];
      },
    });

    expect(resolverConfigWebAuthn(mockConfig({ WEBAUTHN_RP_NAME: 'Yako' }, false))).toEqual({
      rpID: 'localhost',
      rpName: 'Yako',
      expectedOrigins: ['http://localhost:3000'],
    });

    expect(
      resolverConfigWebAuthn(
        mockConfig(
          {
            PANEL_ORIGEN: 'https://panel.yako.co/',
            WEBAUTHN_RP_NAME: 'Yako',
          },
          true,
        ),
      ),
    ).toEqual({
      rpID: 'panel.yako.co',
      rpName: 'Yako',
      expectedOrigins: ['https://panel.yako.co'],
    });

    expect(
      resolverConfigWebAuthn(
        mockConfig(
          {
            WEBAUTHN_ORIGIN: 'https://panel.yako.co, https://app.yako.co/',
            WEBAUTHN_RP_ID: 'yako.co',
            WEBAUTHN_RP_NAME: 'Yako',
          },
          true,
        ),
      ),
    ).toEqual({
      rpID: 'yako.co',
      rpName: 'Yako',
      expectedOrigins: ['https://panel.yako.co', 'https://app.yako.co'],
    });

    expect(() => resolverConfigWebAuthn(mockConfig({ WEBAUTHN_RP_NAME: 'Yako' }, true))).toThrow(
      /WEBAUTHN_ORIGIN/,
    );

    const envBase = {
      DATABASE_URL: 'postgres://yako:yako@localhost:5432/yako',
      TELEGRAM_BOT_TOKEN: '123:abc',
      TELEGRAM_WEBHOOK_SECRET: '1234567890abcdef',
    };
    expect(() => validarEnv({ ...envBase, WEBAUTHN_ORIGIN: 'panel.yako.co' })).toThrow(
      /WEBAUTHN_ORIGIN/,
    );
    expect(
      validarEnv({ ...envBase, WEBAUTHN_ORIGIN: 'https://panel.yako.co,http://localhost:3000' })
        .WEBAUTHN_ORIGIN,
    ).toBe('https://panel.yako.co,http://localhost:3000');
  });

  it('resuelve la cara elegida según caras disponibles y modo de exigencia', () => {
    expect(() => resolverCaraElegida([], undefined, true)).toThrow(ForbiddenException);
    expect(resolverCaraElegida(['academia'], undefined, true)).toBe('academia');
    expect(resolverCaraElegida(['familia'], undefined, true)).toBe('familia');
    expect(() => resolverCaraElegida(['academia'], 'familia', true)).toThrow(ForbiddenException);
    expect(() => resolverCaraElegida(['academia', 'familia'], undefined, true)).toThrow(
      BadRequestException,
    );
    expect(resolverCaraElegida(['academia', 'familia'], 'familia', true)).toBe('familia');
    expect(resolverCaraElegida(['academia', 'familia'], undefined, false)).toBe('academia');
  });

  it('mantiene los botones de confirmación dentro del límite de 20 caracteres', () => {
    expect(textos.botonAutorizar.length).toBeLessThanOrEqual(LIMITE_CARACTERES_TEXTO_BOTON);
    expect(textos.botonRechazar.length).toBeLessThanOrEqual(LIMITE_CARACTERES_TEXTO_BOTON);
  });
});

describe('codigoIngresoDesdeTexto', () => {
  it('lee el mensaje de la página y el código suelto', () => {
    const enlace = new URL(enlaceIngresoWhatsApp('AB34CD56', '573000000000'));

    expect(codigoIngresoDesdeTexto(enlace.searchParams.get('text')!)).toBe('AB34CD56');
    expect(codigoIngresoDesdeTexto(' yako ab34cd56 ')).toBe('AB34CD56');
  });

  it('no confunde una frase con un código', () => {
    for (const texto of ['Yako invitado', 'Hola Yako, cuándo juega Liam', 'YAKO-ABC234', '']) {
      expect(codigoIngresoDesdeTexto(texto)).toBeNull();
    }
  });
});
