import type { TypedConfigService } from '../config/config.service';
import { OpenAiAdaptador } from './adaptadores/openai.adaptador';
import { proveedorDesdeConfig } from './ia.module';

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
});
