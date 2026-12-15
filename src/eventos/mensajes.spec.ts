import type { Partido } from '../partidos/partido.mapper';
import { EVENTOS, EVENTOS_PANEL } from './evento.tipos';
import type { EventoCargado } from './eventos.service';
import {
  botonesDeEvento,
  etiquetaBotonJugador,
  ID_CAMBIAR_JUGADOR,
  lineaDeBitacora,
  panelEnVivo,
  protagonista,
} from './mensajes';

const partido = (parcial: Partial<Partido> = {}): Partido => ({
  id: 'p1',
  equipoId: 'e1',
  rival: 'Deportivo Norte',
  fecha: '2026-09-06',
  competenciaId: 'c1',
  competenciaNombre: 'Liga',
  cantidadTiempos: 2,
  minutosPorTiempo: 25,
  modoCarga: 'en_vivo',
  estado: 'en_progreso',
  tiempoActual: 1,
  tiempoEstado: 'en_curso',
  tiempoIniciadoEn: new Date(),
  marcadorPropio: 1,
  marcadorRival: 0,
  marcadorPropioConfirmado: null,
  marcadorRivalConfirmado: null,
  iniciadoPor: 'u1',
  creadoPor: 'u1',
  cerradoEn: null,
  cerradoPor: null,
  reabiertoEn: null,
  ...parcial,
});

const evento = (parcial: Partial<EventoCargado> = {}): EventoCargado => ({
  id: 'ev1',
  tipo: 'gol',
  equipoOrigen: 'propio',
  jugadorId: 'j1',
  jugadorNombre: 'Jacob',
  jugadorDorsal: 10,
  jugadorPosicion: null,
  jugadorEntraId: null,
  jugadorEntraNombre: null,
  jugadorEntraDorsal: null,
  tiempo: 1,
  minutoCalculado: 23,
  reportadoPor: 'u1',
  reportanteNombre: 'Carlos',
  creadoEn: new Date(),
  ...parcial,
});

describe('etiquetaBotonJugador', () => {
  it('destaca el dorsal en dígitos negrita Unicode y acorta nombres largos para 2 columnas', () => {
    expect(etiquetaBotonJugador({ nombre: 'Jacob', dorsal: 10 })).toBe('𝟭𝟬 · Jacob');
    expect(etiquetaBotonJugador({ nombre: 'Andrés', dorsal: 7 })).toBe('𝟳 · Andrés');
    expect(etiquetaBotonJugador({ nombre: 'Sebastián Rodríguez', dorsal: 14 })).toBe(
      '𝟭𝟰 · Sebastián R.',
    );
    expect(etiquetaBotonJugador({ nombre: 'Maximiliano Hernández', dorsal: 9 })).toBe(
      '𝟵 · Maximiliano…',
    );
    expect(etiquetaBotonJugador({ nombre: 'Alejandrodelmonte', dorsal: 5 })).toBe(
      '𝟱 · Alejandrode…',
    );
    expect(etiquetaBotonJugador({ nombre: 'Samuel', dorsal: null })).toBe('· Samuel');
  });
});

describe('lineaDeBitacora', () => {
  it('deja la crónica del gol con marcador', () => {
    const linea = lineaDeBitacora(evento(), { propio: 1, rival: 0 }, 'Ringo Amaya', 'Norte');

    expect(linea).toBe('⚽ Gol de Jacob #10, min 23 — 1-0');
  });

  it('atribuye al equipo lo que no tiene jugador identificado', () => {
    const linea = lineaDeBitacora(
      evento({ equipoOrigen: 'rival', jugadorId: null, jugadorNombre: null, jugadorDorsal: null }),
      { propio: 1, rival: 1 },
      'Ringo Amaya',
      'Norte',
    );

    expect(linea).toBe('⚽ Gol de Norte, min 23 — 1-1');
  });

  it('no cuelga el marcador de un evento que no lo mueve', () => {
    const linea = lineaDeBitacora(
      evento({ tipo: 'tarjeta_amarilla' }),
      { propio: 1, rival: 0 },
      'Ringo Amaya',
      'Norte',
    );

    expect(linea).toBe('🟨 Amarilla de Jacob #10, min 23');
  });
});

describe('protagonista', () => {
  it('omite el dorsal cuando el jugador no lo tiene', () => {
    const sinDorsal = {
      jugadorNombre: 'Jacob',
      jugadorDorsal: null,
      equipoOrigen: 'propio' as const,
    };

    expect(protagonista(sinDorsal, 'Ringo', 'Norte')).toBe('Jacob');
  });
});

describe('panelEnVivo', () => {
  it('muestra el reloj mientras el tiempo corre', () => {
    const panel = panelEnVivo({
      partido: partido(),
      equipoNombre: 'Ringo Amaya',
      minuto: { minuto: 23, adicion: 0, baseMostrada: 23 },
    });

    expect(panel.texto).toContain('Tiempo 1 · min 23 · 1-0');
    expect(panel.botones.map((b) => b.id)).toContain('ev:gol');
  });

  it('muestra exactamente 11 filas (18 eventos + 4 controles) en el panel principal', () => {
    const panel = panelEnVivo({
      partido: partido(),
      equipoNombre: 'Ringo Amaya',
      minuto: { minuto: 23, adicion: 0, baseMostrada: 23 },
    });
    const ids = panel.botones.map((b) => b.id);

    expect(ids.filter((id) => id.startsWith('ev:'))).toHaveLength(EVENTOS_PANEL.length);
    expect(ids).toHaveLength(22);
    expect(ids).not.toContain('pag:mas');
    expect(ids).not.toContain('ev:gol_penal');
    expect(ids).not.toContain('ev:gol_tiro_libre');
    expect(ids.slice(-4)).toEqual(['pa:fintiempo', 'pa:deshacer', 'pa:resumen', 'pa:finpartido']);
  });

  it('agrega el atajo Cambiar jugador al final cuando hubo auto-asignación al arquero', () => {
    const panel = panelEnVivo({
      partido: partido(),
      equipoNombre: 'Ringo Amaya',
      minuto: { minuto: 23, adicion: 0, baseMostrada: 23 },
      mostrarCambiarJugador: true,
    });

    expect(panel.botones.at(-1)?.id).toBe(ID_CAMBIAR_JUGADOR);
    expect(panel.botones).toHaveLength(23);
  });

  it('ofrece arrancar el siguiente tiempo cuando el actual terminó', () => {
    const panel = panelEnVivo({
      partido: partido({ tiempoEstado: 'finalizado' }),
      equipoNombre: 'Ringo Amaya',
      minuto: { minuto: 26, adicion: 1, baseMostrada: 25 },
    });

    expect(panel.texto).toContain('Tiempo 1 finalizado');
    expect(panel.botones.find((b) => b.id === 'pa:fintiempo')?.texto).toBe('▶️ Tiempo 2');
  });

  it('no ofrece un tiempo que el formato no tiene', () => {
    const panel = panelEnVivo({
      partido: partido({ tiempoActual: 2, tiempoEstado: 'finalizado' }),
      equipoNombre: 'Ringo Amaya',
      minuto: { minuto: 52, adicion: 0, baseMostrada: 52 },
    });

    expect(panel.texto).toContain('era el último');
    expect(panel.botones.map((b) => b.id)).not.toContain('pa:fintiempo');
  });

  it('ofrece "✏️ Corregir" solo en un partido reabierto', () => {
    const ids = (reabiertoEn: Date | null) =>
      panelEnVivo({
        partido: partido({ reabiertoEn }),
        equipoNombre: 'Ringo Amaya',
        minuto: { minuto: 23, adicion: 0, baseMostrada: 23 },
      }).botones.map((b) => b.id);

    expect(ids(null)).not.toContain('pa:corregir');
    expect(ids(new Date())).toContain('pa:corregir');
    // Antes de "Finalizar", que sigue siendo el último.
    expect(ids(new Date()).slice(-2)).toEqual(['pa:corregir', 'pa:finpartido']);
  });

  it('pide dos columnas: con 18 eventos es la mitad de desplazamiento', () => {
    const panel = panelEnVivo({
      partido: partido(),
      equipoNombre: 'Ringo Amaya',
      minuto: { minuto: 23, adicion: 0, baseMostrada: 23 },
    });

    expect(panel.columnas).toBe(2);
  });

  it('respeta el límite de rótulo de los botones', () => {
    const panel = panelEnVivo({
      partido: partido(),
      equipoNombre: 'Ringo Amaya',
      minuto: { minuto: 0, adicion: 0, baseMostrada: 0 },
    });

    for (const boton of panel.botones) {
      expect(boton.texto.length).toBeLessThanOrEqual(20);
    }
  });
});

describe('botonesDeEvento', () => {
  it('ofrece los 18 tipos de evento del panel, en el orden de EVENTOS_PANEL', () => {
    expect(botonesDeEvento().map((b) => b.id)).toEqual(EVENTOS_PANEL.map((e) => `ev:${e.tipo}`));
  });
});

describe('orden de EVENTOS', () => {
  it('arma la grilla de dos columnas del panel en las 9 filas de eventos acordadas', () => {
    expect(EVENTOS_PANEL.map((e) => e.tipo)).toEqual([
      'gol',
      'asistencia',
      'recuperacion',
      'rechazo',
      'bloqueo',
      'salida_centro',
      'regate',
      'pase',
      'tiro_al_arco',
      'tiro_afuera',
      'atajada',
      'penal_atajado',
      'falta_recibida',
      'falta_cometida',
      'tarjeta_amarilla',
      'tarjeta_roja',
      'autogol',
      'cambio',
    ]);
  });

  it('mantiene gol_penal y gol_tiro_libre fuera del panel principal', () => {
    const ocultos = EVENTOS.filter((e) => e.enPanel === false).map((e) => e.tipo);

    expect(ocultos).toEqual(['gol_penal', 'gol_tiro_libre']);
  });
});
