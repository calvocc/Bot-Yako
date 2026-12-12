import type { TypedConfigService } from '../config/config.service';
import type { AmbitoService } from '../estadisticas/ambito';
import { ProveedorIaFalso } from './adaptadores/falso.adaptador';
import { AgenteService } from './agente.service';
import type { ConsultasIaRepo } from './consultas-ia.repo';
import { temporadaDePrueba } from './testing/temporada-de-prueba';

function armar(guion: ConstructorParameters<typeof ProveedorIaFalso>[0], yaHechas = 0) {
  const proveedor = new ProveedorIaFalso(guion);
  const registrar = jest.fn().mockResolvedValue('consulta-1');
  const contarDesde = jest.fn().mockResolvedValue(yaHechas);
  const agente = new AgenteService(
    proveedor,
    { datosDe: jest.fn().mockResolvedValue(temporadaDePrueba()) } as unknown as AmbitoService,
    { registrar, contarDesde } as unknown as ConsultasIaRepo,
    { get: () => 30 } as unknown as TypedConfigService,
  );

  return { agente, proveedor, registrar };
}

const entrada = { equipoId: 'e1', equipoNombre: 'Sub-11', ahora: new Date('2026-10-10T12:00:00Z') };

describe('AgenteService', () => {
  it('pide la herramienta, la ejecuta y responde con los nombres de vuelta', async () => {
    const { agente, proveedor, registrar } = armar([
      {
        llamadas: [
          {
            id: 'c1',
            nombre: 'ficha_jugador',
            argumentos: { jugador: 'J19', ambito: 'temporada' },
          },
        ],
      },
      { texto: 'J19 recuperó 7 balones en la temporada.' },
    ]);

    const resultado = await agente.preguntar({ ...entrada, pregunta: '¿Cómo le fue a Hernán?' });

    expect(resultado).toMatchObject({
      tipo: 'respuesta',
      texto: 'Hernán Rosas recuperó 7 balones en la temporada.',
      consultaId: 'consulta-1',
      preguntaAnonima: '¿Cómo le fue a J19?',
    });

    // Lo que salió hacia la IA nunca lleva un nombre del plantel.
    const enviado = JSON.stringify(proveedor.pedidos);

    expect(enviado).not.toMatch(/Hernán|Jacob|Tomás/);

    // La segunda vuelta lleva el resultado de la herramienta.
    expect(proveedor.pedidos[1].mensajes.at(-1)).toMatchObject({
      rol: 'herramienta',
      llamadaId: 'c1',
      resultado: expect.stringContaining('"recuperaciones":7') as unknown,
    });

    expect(registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        proveedor: 'falso',
        preguntaAnonima: '¿Cómo le fue a J19?',
        respuestaAnonima: 'J19 recuperó 7 balones en la temporada.',
        herramientasUsadas: ['ficha_jugador'],
        tokensEntrada: 20,
        tokensSalida: 10,
      }),
    );
  });

  it('en la última vuelta ya no ofrece herramientas: tiene que contestar', async () => {
    const pedir = {
      llamadas: [{ id: 'x', nombre: 'lista_partidos', argumentos: { ambito: 'temporada' } }],
    };
    const { agente, proveedor } = armar([pedir, pedir, pedir, { texto: 'Listo.' }]);

    const resultado = await agente.preguntar({ ...entrada, pregunta: '¿Cómo vamos?' });

    expect(resultado.tipo).toBe('respuesta');
    expect(proveedor.pedidos).toHaveLength(4);
    expect(proveedor.pedidos[3].herramientas).toEqual([]);
  });

  it('recuerda los intercambios anteriores para las preguntas de seguimiento', async () => {
    const { agente, proveedor } = armar([{ texto: 'En la Copa, 1 gol.' }]);

    await agente.preguntar({
      ...entrada,
      pregunta: '¿Y en la Copa?',
      anteriores: [{ pregunta: '¿Goles de J10?', respuesta: 'J10 hizo 5.' }],
    });

    expect(proveedor.pedidos[0].mensajes.map((m) => m.rol)).toEqual([
      'usuario',
      'asistente',
      'usuario',
    ]);
  });

  it('respeta el tope diario sin llamar a la IA', async () => {
    const { agente, proveedor } = armar([], 30);

    expect(await agente.preguntar({ ...entrada, pregunta: 'x' })).toEqual({
      tipo: 'cuota',
      limite: 30,
    });
    expect(proveedor.pedidos).toHaveLength(0);
  });

  it('un error de la IA no se propaga: devuelve error y no registra nada', async () => {
    const { agente, registrar } = armar([new Error('429')]);

    expect(await agente.preguntar({ ...entrada, pregunta: 'x' })).toEqual({ tipo: 'error' });
    expect(registrar).not.toHaveBeenCalled();
  });

  it('el prompt lleva las reglas primero y el plantel con alias', async () => {
    const { agente, proveedor } = armar([{ texto: 'ok' }]);

    await agente.preguntar({ ...entrada, pregunta: 'x' });

    const sistema = proveedor.pedidos[0].sistema;

    expect(sistema.startsWith('Eres el asistente de estadísticas de Yako')).toBe(true);
    expect(sistema).toContain('Plantel: J19, J10, J4.');
    expect(sistema).toContain('Torneos de la temporada: Liga del Atlántico, Copa Verano.');
  });
});
