import { CacheRapidaService } from '../core/cache/cache-rapida.service';
import type { Partido } from './partido.mapper';
import { CachePartidoVivoService, partidoConDeltaDeEvento } from './cache-partido-vivo.service';

const partidoBase: Partido = {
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
  tiempoIniciadoEn: new Date('2026-12-15T15:00:00Z'),
  marcadorPropio: 1,
  marcadorRival: 0,
  marcadorPropioConfirmado: null,
  marcadorRivalConfirmado: null,
  iniciadoPor: 'u1',
  creadoPor: 'u1',
  cerradoEn: null,
  cerradoPor: null,
  reabiertoEn: null,
};

describe('CachePartidoVivoService', () => {
  it('actualiza marcador optimista en goles y autogoles igual que el trigger de Postgres', () => {
    expect(partidoConDeltaDeEvento(partidoBase, 'gol', 'propio').marcadorPropio).toBe(2);
    expect(partidoConDeltaDeEvento(partidoBase, 'gol_penal', 'rival').marcadorRival).toBe(1);
    expect(partidoConDeltaDeEvento(partidoBase, 'autogol', 'propio').marcadorRival).toBe(1);
    expect(partidoConDeltaDeEvento(partidoBase, 'autogol', 'rival').marcadorPropio).toBe(2);
    expect(partidoConDeltaDeEvento(partidoBase, 'recuperacion', 'propio')).toBe(partidoBase);
  });

  it('mantiene actualizado enCancha tras un cambio optimista y lo invalida al cerrar', async () => {
    const cache = new CacheRapidaService(undefined, { habilitada: true });
    const vivo = new CachePartidoVivoService(cache);
    const estado = {
      partido: partidoBase,
      tiempos: [{ numero: 1, iniciadoEn: new Date('2026-12-15T15:00:00Z'), finalizadoEn: null }],
    };

    await vivo.guardarEstado('p1', estado);
    await vivo.guardarEnCancha('p1', new Set(['j1', 'j2']));

    vivo.aplicarEventoOptimista(estado, {
      tipo: 'cambio',
      equipoOrigen: 'propio',
      jugadorId: 'j1',
      jugadorEntraId: 'j3',
    });

    const enCancha = await vivo.obtenerEnCancha('p1');

    expect(enCancha).toEqual(new Set(['j2', 'j3']));

    await vivo.invalidarPartido('p1');
    expect(await vivo.obtenerEstado('p1')).toBeNull();
    expect(await vivo.obtenerEnCancha('p1')).toBeNull();
  });

  it('actualizarPartido conserva competenciaNombre cuando el partido actualizado viene sin join', async () => {
    const cache = new CacheRapidaService(undefined, { habilitada: true });
    const vivo = new CachePartidoVivoService(cache);
    const conCompetencia: Partido = { ...partidoBase, competenciaNombre: 'Copa Verano' };

    await vivo.guardarEstado('p1', {
      partido: conCompetencia,
      tiempos: [{ numero: 1, iniciadoEn: partidoBase.tiempoIniciadoEn!, finalizadoEn: null }],
    });

    await vivo.actualizarPartido({ ...partidoBase, marcadorPropio: 3, competenciaNombre: null });

    const actualizado = await vivo.obtenerEstado('p1');

    expect(actualizado?.partido.marcadorPropio).toBe(3);
    expect(actualizado?.partido.competenciaNombre).toBe('Copa Verano');
  });
});
