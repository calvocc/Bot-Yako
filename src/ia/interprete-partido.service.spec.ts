import type { JugadoresService } from '../jugadores/jugadores.service';
import { ProveedorIaFalso } from './adaptadores/falso.adaptador';
import type { AgenteService } from './agente.service';
import type { ConsultasIaRepo } from './consultas-ia.repo';
import { InterpretePartidoService, leerPartido } from './interprete-partido.service';

const TEXTO = 'partido el sábado contra Halcones por la Copa Norte, 2 tiempos de 25';

describe('leerPartido', () => {
  const leer = (datos: unknown, texto = TEXTO) => leerPartido(JSON.stringify(datos), texto);

  it('devuelve lo que está escrito en el mensaje', () => {
    expect(
      leer({
        rival: ' Halcones ',
        fecha: 'el sábado',
        ya_se_jugo: false,
        competencia: 'Copa Norte',
        tiempos: 2,
        minutos: 25,
      }),
    ).toEqual({
      rival: 'Halcones',
      fecha: 'el sábado',
      yaSeJugo: false,
      competencia: 'Copa Norte',
      tiempos: 2,
      minutos: 25,
    });
  });

  it('descarta lo que la IA inventó o no tiene sentido', () => {
    expect(
      leer({
        rival: 'Tigres',
        fecha: '2026-12-26',
        competencia: 7,
        tiempos: 40,
        minutos: '25',
      }),
    ).toEqual({ yaSeJugo: false });
  });

  it('descarta el rival que tocó el alias de un chico', () => {
    const partido = leerPartido(
      JSON.stringify({ rival: 'San J7', fecha: 'mañana' }),
      'partido mañana contra San J7',
      'partido mañana contra San Juan',
    );

    expect(partido).toMatchObject({ rival: undefined, fecha: 'mañana' });
  });

  it('acepta el JSON envuelto en ``` y rechaza lo que no es un objeto', () => {
    expect(leerPartido('```json\n{"rival":"Halcones"}\n```', TEXTO)?.rival).toBe('Halcones');
    expect(leerPartido('no sé', TEXTO)).toBeNull();
    expect(leerPartido('[]', TEXTO)).toBeNull();
  });
});

describe('InterpretePartidoService', () => {
  const armar = (
    guion: ConstructorParameters<typeof ProveedorIaFalso>[0],
    cuota: unknown = null,
  ) => {
    const proveedor = new ProveedorIaFalso(guion);
    const registrar = jest.fn().mockResolvedValue('id');
    const servicio = new InterpretePartidoService(
      proveedor,
      { cuotaDelStaff: () => Promise.resolve(cuota) } as unknown as AgenteService,
      {
        listar: () => Promise.resolve([{ id: 'a', nombre: 'Juan Pérez', dorsal: 7 }]),
      } as unknown as JugadoresService,
      { registrar } as unknown as ConsultasIaRepo,
    );

    return { servicio, proveedor, registrar };
  };

  it('la IA no recibe el nombre de un chico, y el consumo queda registrado', async () => {
    const { servicio, proveedor, registrar } = armar([{ texto: '{"rival":"Halcones"}' }]);
    const resultado = await servicio.interpretar({
      equipoId: 'e',
      usuarioId: 'u',
      texto: 'partido contra Halcones, lleva los petos Juan Pérez',
    });

    expect(resultado).toMatchObject({ tipo: 'leido', partido: { rival: 'Halcones' } });
    expect(JSON.stringify(proveedor.pedidos)).not.toContain('Juan');
    expect(registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        audiencia: 'staff',
        herramientasUsadas: ['crear_partido'],
        preguntaAnonima: 'partido contra Halcones, lleva los petos J7',
      }),
    );
  });

  it('sin cuota no llama a la IA; si falla, lo dice sin registrar nada', async () => {
    const sinCuota = armar([], { tipo: 'cuota', limite: 30 });

    expect(await sinCuota.servicio.interpretar({ equipoId: 'e', texto: TEXTO })).toEqual({
      tipo: 'cuota',
    });
    expect(sinCuota.proveedor.pedidos).toHaveLength(0);

    const caida = armar([new Error('timeout')]);

    expect(await caida.servicio.interpretar({ equipoId: 'e', texto: TEXTO })).toEqual({
      tipo: 'error',
    });
    expect(caida.registrar).not.toHaveBeenCalled();
  });
});
