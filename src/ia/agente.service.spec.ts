import type { TypedConfigService } from '../config/config.service';
import type { AmbitoService } from '../estadisticas/ambito';
import { ProveedorIaFalso } from './adaptadores/falso.adaptador';
import { AgenteService, REGLAS } from './agente.service';
import type { ConsultasIaRepo } from './consultas-ia.repo';
import { temporadaDePrueba } from './testing/temporada-de-prueba';

const TOPES: Record<string, number> = { IA_PREGUNTAS_POR_DIA: 30, IA_PREGUNTAS_FAMILIA_POR_DIA: 5 };

function armar(
  guion: ConstructorParameters<typeof ProveedorIaFalso>[0],
  yaHechas = 0,
  yaHechasFamilia = 0,
) {
  const proveedor = new ProveedorIaFalso(guion);
  const registrar = jest.fn().mockResolvedValue('consulta-1');
  const contarDelStaffDesde = jest.fn().mockResolvedValue(yaHechas);
  const contarDeFamiliaDesde = jest.fn().mockResolvedValue(yaHechasFamilia);
  // 2026 tiene la temporada de prueba; 2025, nada (para probar el error).
  const datosDe = jest.fn((_equipo: string, anio: number) =>
    Promise.resolve(
      anio === 2026
        ? temporadaDePrueba()
        : { partidos: [], plantilla: [], porPartido: [], filas: [] },
    ),
  );
  const agente = new AgenteService(
    proveedor,
    {
      datosDe,
      temporadasCon: jest.fn().mockResolvedValue([2026, 2025]),
    } as unknown as AmbitoService,
    { registrar, contarDelStaffDesde, contarDeFamiliaDesde } as unknown as ConsultasIaRepo,
    { get: (clave: string) => TOPES[clave] } as unknown as TypedConfigService,
  );

  return { agente, proveedor, registrar, contarDeFamiliaDesde, datosDe };
}

const hernanId = temporadaDePrueba().plantilla.find((j) => j.dorsal === 19)!.id;

const entrada = { equipoId: 'e1', equipoNombre: 'Sub-11', ahora: new Date('2026-10-10T12:00:00Z') };

describe('AgenteService', () => {
  it('consulta otro año cuando la IA pasa temporada, y el prompt lista los años con datos', async () => {
    const { agente, proveedor, datosDe } = armar([
      {
        llamadas: [
          {
            id: 'c1',
            nombre: 'resumen_equipo',
            argumentos: { ambito: 'temporada', temporada: 2025 },
          },
        ],
      },
      { texto: 'En 2025 no hay partidos.' },
    ]);

    await agente.preguntar({ ...entrada, pregunta: '¿Cómo nos fue el año pasado?' });

    expect(proveedor.pedidos[0].sistema).toContain('Temporadas con datos: 2026, 2025.');
    expect(datosDe).toHaveBeenCalledWith('e1', 2025, { tipo: 'temporada' });
    expect(proveedor.pedidos[1].mensajes.at(-1)).toMatchObject({
      rol: 'herramienta',
      resultado: JSON.stringify({ error: 'No hay partidos cerrados en 2025.' }),
    });
  });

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

    expect(sistema.startsWith('Eres el asistente de estadísticas y entrenamiento de Yako')).toBe(
      true,
    );
    expect(sistema).toContain('Plantel: J19, J10, J4.');
    expect(sistema).toContain('Torneos de la temporada: Liga del Atlántico, Copa Verano.');
  });

  it('pide el formato del bot: título, bloques con emoji y la sugerencia con 💡', async () => {
    const { agente, proveedor } = armar([{ texto: 'ok' }]);

    await agente.preguntar({ ...entrada, pregunta: 'x' });

    const sistema = proveedor.pedidos[0].sistema;

    expect(sistema).toContain('🏟️ RESULTADOS');
    expect(sistema).toContain('💡');
    expect(sistema).toContain('Texto plano: sin markdown');
    // El formato y su ejemplo no nombran alias: J19 o S1 podrían ser chicos reales del plantel.
    expect(REGLAS.slice(REGLAS.indexOf('Formato ('))).not.toMatch(/\b[JS]\d+\b/u);
  });

  it('puede dar consejos de entrenamiento para niños, con su ficha y sin consejos médicos', () => {
    expect(REGLAS).toContain('consejos de fútbol formativo');
    expect(REGLAS).toContain('consulta antes ficha_jugador');
    expect(REGLAS).toContain('sin pesas, sin dietas ni suplementos');
    expect(REGLAS).toContain('pediatra');
    expect(REGLAS).toContain('🏃 EJERCICIOS');
    // Lo que no es fútbol sigue fuera.
    expect(REGLAS).toContain('no tiene que ver con el fútbol ni con el equipo');
  });
});

describe('AgenteService para una familia', () => {
  const deFamilia = { ...entrada, usuarioId: 'papa-1', familia: { jugadorId: hernanId } };

  it('el prompt habla solo de su hijo y la ficha de otro chico no sale', async () => {
    const { agente, proveedor, registrar } = armar([
      { llamadas: [{ id: 'c1', nombre: 'ficha_jugador', argumentos: { jugador: 'J10' } }] },
      { texto: 'Solo puedo contarte sobre J19.' },
    ]);

    const resultado = await agente.preguntar({ ...deFamilia, pregunta: '¿Y Jacob?' });

    const sistema = proveedor.pedidos[0].sistema;

    expect(sistema).toContain('Te pregunta la familia de J19');
    expect(sistema).toContain('Jugador: J19.');
    expect(sistema).not.toContain('J10');
    expect(proveedor.pedidos[0].herramientas.map((h) => h.nombre)).not.toContain('minutos_plantel');
    expect(proveedor.pedidos[1].mensajes.at(-1)).toMatchObject({
      rol: 'herramienta',
      resultado: expect.stringContaining('Solo puedes consultar a J19') as unknown,
    });
    expect(resultado).toMatchObject({ texto: 'Solo puedo contarte sobre Hernán Rosas.' });
    expect(registrar).toHaveBeenCalledWith(
      expect.objectContaining({ audiencia: 'familia', usuarioId: 'papa-1' }),
    );
  });

  it('tiene su propio tope por persona, aparte del staff', async () => {
    const { agente, proveedor, contarDeFamiliaDesde } = armar([], 30, 5);

    expect(await agente.preguntar({ ...deFamilia, pregunta: 'x' })).toEqual({
      tipo: 'cuota',
      limite: 5,
    });
    expect(contarDeFamiliaDesde).toHaveBeenCalledWith('papa-1', expect.any(Date));
    expect(proveedor.pedidos).toHaveLength(0);
  });

  it('un tope de staff agotado no frena a la familia', async () => {
    const { agente } = armar([{ texto: 'ok' }], 30, 0);

    expect(await agente.preguntar({ ...deFamilia, pregunta: 'x' })).toMatchObject({
      tipo: 'respuesta',
    });
  });

  it('un jugador que no es del equipo no se responde', async () => {
    const { agente, proveedor } = armar([{ texto: 'ok' }]);

    expect(
      await agente.preguntar({ ...deFamilia, familia: { jugadorId: 'otro' }, pregunta: 'x' }),
    ).toEqual({ tipo: 'error' });
    expect(proveedor.pedidos).toHaveLength(0);
  });
});
