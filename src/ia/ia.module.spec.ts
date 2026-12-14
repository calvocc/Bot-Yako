import type { TypedConfigService } from '../config/config.service';
import { OpenAiAdaptador } from './adaptadores/openai.adaptador';
import { MODELO_POR_DEFECTO, proveedorDesdeConfig } from './ia.module';

const config = (valores: Record<string, unknown>) =>
  ({ get: (clave: string) => valores[clave] }) as unknown as TypedConfigService;

describe('proveedorDesdeConfig', () => {
  it('sin clave, la IA queda apagada', () => {
    const proveedor = proveedorDesdeConfig(
      config({ IA_PROVEEDOR: 'openai', IA_MODELO: 'gpt-4o-mini' }),
    );

    expect(proveedor.activo).toBe(false);
  });

  it('con clave de OpenAI, usa el modelo configurado', () => {
    const proveedor = proveedorDesdeConfig(
      config({ IA_PROVEEDOR: 'openai', IA_MODELO: 'gpt-4o-mini', OPENAI_API_KEY: 'sk-prueba' }),
    );

    expect(proveedor).toBeInstanceOf(OpenAiAdaptador);
    expect(proveedor.modelo).toBe('gpt-4o-mini');
  });

  it('sin IA_MODELO, usa el modelo por defecto del proveedor', () => {
    const proveedor = proveedorDesdeConfig(
      config({ IA_PROVEEDOR: 'openai', OPENAI_API_KEY: 'sk-prueba' }),
    );

    expect(proveedor.modelo).toBe(MODELO_POR_DEFECTO.openai);
  });

  it('con IA_PROVEEDOR=meta y su clave, usa Muse con el modelo configurado', () => {
    const proveedor = proveedorDesdeConfig(
      config({
        IA_PROVEEDOR: 'meta',
        IA_MODELO: 'muse-ember',
        META_API_KEY: 'meta-prueba',
        OPENAI_API_KEY: 'sk-prueba',
      }),
    );

    expect(proveedor).toBeInstanceOf(OpenAiAdaptador);
    expect(proveedor.proveedor).toBe('meta');
    expect(proveedor.modelo).toBe('muse-ember');
  });

  it('con IA_PROVEEDOR=meta sin su clave, la IA queda apagada aunque haya clave de OpenAI', () => {
    const proveedor = proveedorDesdeConfig(
      config({ IA_PROVEEDOR: 'meta', OPENAI_API_KEY: 'sk-prueba' }),
    );

    expect(proveedor.activo).toBe(false);
  });

  it('con IA_PROVEEDOR=meta sin IA_MODELO, usa el modelo por defecto de Meta', () => {
    const proveedor = proveedorDesdeConfig(
      config({ IA_PROVEEDOR: 'meta', META_API_KEY: 'meta-prueba' }),
    );

    expect(proveedor.modelo).toBe(MODELO_POR_DEFECTO.meta);
  });

  it('con IA_PROVEEDOR=meta, manda el esfuerzo de razonamiento configurado', async () => {
    const proveedor = proveedorDesdeConfig(
      config({ IA_PROVEEDOR: 'meta', META_API_KEY: 'meta-prueba', IA_ESFUERZO: 'medium' }),
    );
    const create = jest.fn().mockResolvedValue({ choices: [{ message: { content: 'ok' } }] });
    // El cliente real va a la red: se reemplaza por uno falso para ver qué se manda.
    Object.assign(proveedor, { cliente: { chat: { completions: { create } } } });

    await proveedor.responder({ sistema: 's', maxTokens: 10, herramientas: [], mensajes: [] });

    expect(create).toHaveBeenCalledWith(expect.objectContaining({ reasoning_effort: 'medium' }));
  });
});
