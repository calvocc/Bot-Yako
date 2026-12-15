import { ChannelRegistry } from '../channels/channel.registry';
import { FakeChannelAdapter } from '../channels/testing/fake.adapter';
import { CacheRapidaService } from '../core/cache/cache-rapida.service';
import { CachePartidoVivoService } from '../partidos/cache-partido-vivo.service';
import type { Partido } from '../partidos/partido.mapper';
import { ColaEventosEnVivoService } from './cola-eventos-vivo.service';
import type { EventosService, SolicitudEvento } from './eventos.service';

const partidoVivo: Partido = {
  id: 'p1',
  equipoId: 'e1',
  rival: 'Tigres',
  fecha: '2026-12-15',
  competenciaId: null,
  competenciaNombre: null,
  cantidadTiempos: 2,
  minutosPorTiempo: 25,
  modoCarga: 'en_vivo',
  estado: 'en_progreso',
  tiempoActual: 1,
  tiempoEstado: 'en_curso',
  tiempoIniciadoEn: new Date(Date.now() - 10 * 60_000),
  marcadorPropio: 0,
  marcadorRival: 0,
  marcadorPropioConfirmado: null,
  marcadorRivalConfirmado: null,
  iniciadoPor: 'u1',
  creadoPor: 'u1',
  cerradoEn: null,
  cerradoPor: null,
  reabiertoEn: null,
};

function crearEscenario(registrarMock: jest.Mock) {
  const cache = new CacheRapidaService(undefined, { habilitada: true });
  const cachePartido = new CachePartidoVivoService(cache);
  const adaptador = new FakeChannelAdapter('telegram');
  const canales = new ChannelRegistry();

  canales.registrar(adaptador);

  const cola = new ColaEventosEnVivoService(
    { registrar: registrarMock } as unknown as EventosService,
    cachePartido,
    undefined,
    { asincrono: true, retrasosReintentoMs: [5, 5], canales },
  );

  const estado = {
    partido: partidoVivo,
    tiempos: [{ numero: 1, iniciadoEn: partidoVivo.tiempoIniciadoEn!, finalizadoEn: null }],
  };

  return { cola, cachePartido, adaptador, estado };
}

describe('ColaEventosEnVivoService (Opción B)', () => {
  it('responde de inmediato sin esperar a Postgres y persiste en orden FIFO al drenar', async () => {
    const orden: string[] = [];
    let liberarPrimero!: () => void;
    const esperaPrimero = new Promise<void>((r) => {
      liberarPrimero = r;
    });

    const registrar = jest.fn().mockImplementation(async (sol: SolicitudEvento) => {
      if (sol.tipo === 'gol') await esperaPrimero;
      orden.push(sol.tipo);

      return {
        tipo: 'registrado' as const,
        evento: { id: sol.id ?? 'ev' },
        partido: partidoVivo,
        marcador: { propio: 1, rival: 0 },
      };
    });

    const { cola, estado } = crearEscenario(registrar);

    const res1 = await cola.registrarOptimista({
      solicitud: {
        partidoId: 'p1',
        tipo: 'gol',
        equipoOrigen: 'propio',
        jugadorId: 'j1',
        reportadoPor: 'u1',
      },
      estado,
      jugador: { id: 'j1', nombre: 'Jacob', dorsal: 10, posicion: 'delantero' },
      reportanteNombre: 'Carlos',
      equipoNombre: 'Sub-11',
    });

    // Respondió de inmediato aunque el primero todavía está bloqueado en Postgres.
    expect(res1.tipo).toBe('registrado');
    if (res1.tipo === 'registrado') {
      expect(res1.marcador).toEqual({ propio: 1, rival: 0 });
      expect(res1.evento.id).toMatch(/^[0-9a-f-]{36}$/);
    }
    expect(orden).toEqual([]);

    await cola.registrarOptimista({
      solicitud: {
        partidoId: 'p1',
        tipo: 'asistencia',
        equipoOrigen: 'propio',
        jugadorId: 'j2',
        reportadoPor: 'u1',
      },
      estado,
      jugador: { id: 'j2', nombre: 'Andrés', dorsal: 7, posicion: 'mediocampista' },
      reportanteNombre: 'Carlos',
      equipoNombre: 'Sub-11',
    });

    liberarPrimero();
    await cola.drenar('p1');

    expect(orden).toEqual(['gol', 'asistencia']);
  });

  it('detecta posibles duplicados dentro de 60s en memoria antes de encolar', async () => {
    const registrar = jest.fn().mockResolvedValue({
      tipo: 'registrado' as const,
      evento: { id: 'ev1' },
      partido: partidoVivo,
      marcador: { propio: 1, rival: 0 },
    });
    const { cola, estado } = crearEscenario(registrar);

    const primero = await cola.registrarOptimista({
      solicitud: {
        partidoId: 'p1',
        tipo: 'gol',
        equipoOrigen: 'propio',
        jugadorId: 'j1',
        reportadoPor: 'u1',
      },
      estado,
      jugador: { id: 'j1', nombre: 'Jacob', dorsal: 10, posicion: 'delantero' },
      reportanteNombre: 'Carlos',
      equipoNombre: 'Sub-11',
    });

    const duplicado = await cola.registrarOptimista({
      solicitud: {
        partidoId: 'p1',
        tipo: 'gol',
        equipoOrigen: 'propio',
        jugadorId: 'j1',
        reportadoPor: 'u2',
      },
      estado,
      jugador: { id: 'j1', nombre: 'Jacob', dorsal: 10, posicion: 'delantero' },
      reportanteNombre: 'Ana',
      equipoNombre: 'Sub-11',
    });

    expect(primero.tipo).toBe('registrado');
    expect(duplicado.tipo).toBe('posible_duplicado');
    await cola.drenar('p1');
    expect(registrar).toHaveBeenCalledTimes(1);
  });

  it('reintenta ante un error transitorio y avisa al chat si falla definitivamente o si el partido cerró', async () => {
    const registrar = jest
      .fn()
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce({ tipo: 'partido_cerrado' as const, partido: partidoVivo });

    const { cola, adaptador, estado } = crearEscenario(registrar);

    await cola.registrarOptimista({
      solicitud: {
        partidoId: 'p1',
        tipo: 'recuperacion',
        equipoOrigen: 'propio',
        jugadorId: 'j1',
        reportadoPor: 'u1',
      },
      estado,
      jugador: { id: 'j1', nombre: 'Jacob', dorsal: 10, posicion: 'defensa' },
      reportanteNombre: 'Carlos',
      equipoNombre: 'Sub-11',
      destinoAviso: { canal: 'telegram', chatId: 'chat-1' },
    });

    await cola.drenar('p1');

    expect(registrar).toHaveBeenCalledTimes(2);
    expect(adaptador.enviados).toHaveLength(1);
    expect(adaptador.ultimoTexto).toContain('el partido ya estaba cerrado');
  });

  it('no sobrescribe la caché con el marcador viejo de Gol #1 mientras Gol #2 sigue en cola', async () => {
    let liberarGol1!: () => void;
    const esperaGol1 = new Promise<void>((r) => {
      liberarGol1 = r;
    });
    let liberarGol2!: () => void;
    const esperaGol2 = new Promise<void>((r) => {
      liberarGol2 = r;
    });

    let llamadas = 0;
    const registrar = jest.fn().mockImplementation(async (sol: SolicitudEvento) => {
      llamadas += 1;
      const n = llamadas;

      if (n === 1) await esperaGol1;
      if (n === 2) await esperaGol2;

      return {
        tipo: 'registrado' as const,
        evento: { id: sol.id ?? `ev-${n}` },
        partido: { ...partidoVivo, marcadorPropio: n },
        marcador: { propio: n, rival: 0 },
      };
    });

    const { cola, cachePartido, estado } = crearEscenario(registrar);

    await cachePartido.guardarEstado('p1', estado);

    const res1 = await cola.registrarOptimista({
      solicitud: {
        partidoId: 'p1',
        tipo: 'gol',
        equipoOrigen: 'propio',
        jugadorId: 'j1',
        reportadoPor: 'u1',
      },
      estado,
      jugador: { id: 'j1', nombre: 'Jacob', dorsal: 10, posicion: 'delantero' },
      reportanteNombre: 'Carlos',
      equipoNombre: 'Sub-11',
    });

    const estadoTrasGol1 = (await cachePartido.obtenerEstado('p1'))!;

    await cola.registrarOptimista({
      solicitud: {
        partidoId: 'p1',
        tipo: 'gol',
        equipoOrigen: 'propio',
        jugadorId: 'j2',
        reportadoPor: 'u1',
      },
      estado: estadoTrasGol1,
      jugador: { id: 'j2', nombre: 'Andrés', dorsal: 7, posicion: 'delantero' },
      reportanteNombre: 'Carlos',
      equipoNombre: 'Sub-11',
    });

    expect(res1.tipo).toBe('registrado');
    // Termina Gol #1 mientras Gol #2 sigue esperando en cola.
    liberarGol1();
    await new Promise((r) => setTimeout(r, 15));

    // La caché debe conservar el 2-0 optimista de Gol #2, nunca retroceder a 1-0.
    expect((await cachePartido.obtenerEstado('p1'))?.partido.marcadorPropio).toBe(2);

    liberarGol2();
    await cola.drenar('p1');
    expect((await cachePartido.obtenerEstado('p1'))?.partido.marcadorPropio).toBe(2);
  });

  it('trata 23505 en eventos_pkey como éxito idempotente sin avisar falso fallo al chat', async () => {
    const registrar = jest
      .fn()
      .mockRejectedValueOnce(new Error('connection reset'))
      .mockRejectedValueOnce({ code: '23505', constraint_name: 'eventos_pkey' });

    const { cola, adaptador, estado } = crearEscenario(registrar);

    await cola.registrarOptimista({
      solicitud: {
        partidoId: 'p1',
        tipo: 'gol',
        equipoOrigen: 'propio',
        jugadorId: 'j1',
        reportadoPor: 'u1',
      },
      estado,
      jugador: { id: 'j1', nombre: 'Jacob', dorsal: 10, posicion: 'delantero' },
      reportanteNombre: 'Carlos',
      equipoNombre: 'Sub-11',
      destinoAviso: { canal: 'telegram', chatId: 'chat-1' },
    });

    await cola.drenar('p1');

    expect(registrar).toHaveBeenCalledTimes(2);
    expect(adaptador.enviados).toHaveLength(0);
  });
});
