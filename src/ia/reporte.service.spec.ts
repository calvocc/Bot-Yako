import type { TypedConfigService } from '../config/config.service';
import type { AmbitoService } from '../estadisticas/ambito';
import type { PedidoAnalisis } from '../estadisticas/analisis';
import { ProveedorIaFalso } from './adaptadores/falso.adaptador';
import type { ConsultasIaRepo } from './consultas-ia.repo';
import { leerAnalisis, ReporteIaService } from './reporte.service';
import { temporadaDePrueba } from './testing/temporada-de-prueba';

const TOPES: Record<string, number> = { IA_PREGUNTAS_POR_DIA: 30, IA_PREGUNTAS_FAMILIA_POR_DIA: 5 };
const AHORA = new Date('2026-10-10T12:00:00Z');

const RESPUESTA = {
  resumen: 'J10 jugó el partido de la Copa Verano y marcó 1 gol.',
  fortalezas: [
    { cifra: 1, unidad: 'GOL', texto: 'J10 definió con calma.' },
    { cifra: '2', unidad: 'TIROS AL ARCO', texto: 'Se animó a patear.' },
    { cifra: '3', unidad: 'APORTES', texto: 'Siempre cerca del gol.' },
    { cifra: '9', unidad: 'DE MÁS', texto: 'Esta sobra.' },
  ],
  mejorar: 'Seguir buscando el arco.',
  meta: 'Llegar a 3 tiros al arco cada 60 minutos.',
};

function armar(guion: ConstructorParameters<typeof ProveedorIaFalso>[0], hechas = 0) {
  const proveedor = new ProveedorIaFalso(guion);
  const registrar = jest.fn().mockResolvedValue('consulta-1');
  const contarDelStaffDesde = jest.fn().mockResolvedValue(hechas);
  const contarDeFamiliaDesde = jest.fn().mockResolvedValue(hechas);
  const datosDe = jest.fn().mockResolvedValue(temporadaDePrueba());
  const servicio = new ReporteIaService(
    proveedor,
    { datosDe } as unknown as AmbitoService,
    { registrar, contarDelStaffDesde, contarDeFamiliaDesde } as unknown as ConsultasIaRepo,
    { get: (clave: string) => TOPES[clave] } as unknown as TypedConfigService,
  );

  return { servicio, proveedor, registrar, contarDeFamiliaDesde, datosDe };
}

const pedido: PedidoAnalisis = {
  equipoId: 'e1',
  equipoNombre: 'Sub-11',
  jugadorId: 'j',
  ambito: { tipo: 'campeonato', competenciaId: 'c2' },
  usuarioId: 'u1',
  audiencia: 'familia',
};

describe('ReporteIaService', () => {
  it('analiza la temporada pedida: sin año, la de la fecha; con año, ese', async () => {
    const { servicio, datosDe } = armar([
      { texto: JSON.stringify(RESPUESTA) },
      { texto: JSON.stringify(RESPUESTA) },
    ]);

    await servicio.analizar(pedido, AHORA);
    await servicio.analizar({ ...pedido, temporada: 2025 }, AHORA);

    expect(datosDe.mock.calls.map((c: unknown[]) => c[1])).toEqual([AHORA.getFullYear(), 2025]);
  });

  it('manda solo alias y datos del chico, pide JSON y devuelve el análisis con su nombre', async () => {
    const { servicio, proveedor, registrar } = armar([{ texto: JSON.stringify(RESPUESTA) }]);

    const resultado = await servicio.analizar(pedido, AHORA);

    expect(resultado).toMatchObject({
      tipo: 'analisis',
      analisis: {
        resumen: 'Jacob jugó el partido de la Copa Verano y marcó 1 gol.',
        mejorar: 'Seguir buscando el arco.',
      },
      comparacion: { anterior: 'Liga del Atlántico', actual: 'Copa Verano', filas: [] },
    });
    if (resultado.tipo !== 'analisis') throw new Error('esperaba el análisis');
    // Tres fortalezas como mucho; la cifra numérica pasa a texto.
    expect(resultado.analisis.fortalezas).toEqual([
      { cifra: '1', unidad: 'GOL', texto: 'Jacob definió con calma.' },
      { cifra: '2', unidad: 'TIROS AL ARCO', texto: 'Se animó a patear.' },
      { cifra: '3', unidad: 'APORTES', texto: 'Siempre cerca del gol.' },
    ]);

    const [enviado] = proveedor.pedidos;

    expect(enviado).toMatchObject({ formato: 'json', herramientas: [] });
    // Ni su nombre ni el de sus compañeros, ni datos de otros chicos.
    expect(JSON.stringify(proveedor.pedidos)).not.toMatch(/Hernán|Jacob|Tomás/);
    expect(JSON.stringify(enviado.mensajes)).not.toMatch(/J19|J4\b/);
    expect(JSON.parse((enviado.mensajes[0] as { texto: string }).texto)).toMatchObject({
      jugador: 'J10',
      ambito: 'Copa Verano',
      partidosJugados: 1,
      totales: { goles: 1, tirosAlArco: 2 },
    });
    expect(registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        audiencia: 'familia',
        usuarioId: 'u1',
        preguntaAnonima: '[reporte] J10 · Copa Verano',
      }),
    );
    expect(JSON.stringify(registrar.mock.calls)).not.toMatch(/Jacob/);
  });

  it('con el tope de la familia agotado no llama a la IA', async () => {
    const { servicio, proveedor, contarDeFamiliaDesde } = armar([], 5);

    expect(await servicio.analizar(pedido, AHORA)).toEqual({ tipo: 'cuota', limite: 5 });
    expect(contarDeFamiliaDesde).toHaveBeenCalledWith('u1', expect.any(Date));
    expect(proveedor.pedidos).toHaveLength(0);
  });

  it('una respuesta que no es el JSON pedido, o un error de la IA, es un error amable', async () => {
    const { servicio, registrar } = armar([{ texto: 'Jacob jugó bien.' }, new Error('timeout')]);

    expect(await servicio.analizar(pedido, AHORA)).toEqual({ tipo: 'error' });
    expect(await servicio.analizar(pedido, AHORA)).toEqual({ tipo: 'error' });
    expect(registrar).not.toHaveBeenCalled();
  });
});

describe('leerAnalisis', () => {
  it('acepta el JSON entre ``` y rechaza si falta una parte', () => {
    expect(leerAnalisis('```json\n' + JSON.stringify(RESPUESTA) + '\n```')?.meta).toBe(
      RESPUESTA.meta,
    );
    expect(leerAnalisis(JSON.stringify({ ...RESPUESTA, meta: '' }))).toBeNull();
    expect(leerAnalisis(JSON.stringify({ ...RESPUESTA, fortalezas: [] }))).toBeNull();
    expect(leerAnalisis('no es json')).toBeNull();
  });
});
