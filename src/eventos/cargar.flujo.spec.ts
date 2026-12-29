import type { MensajeAdicional } from '../channels/channel.types';
import { seleccionDePrueba } from '../channels/testing/fake.adapter';
import type { ContextoFlujo, Paso } from '../conversacion/flow.types';
import {
  CLAVE_EQUIPO_ID,
  CLAVE_EQUIPO_NOMBRE,
} from '../conversacion/pasos-comunes/selector-equipo';
import { CacheRapidaService } from '../core/cache/cache-rapida.service';
import type { EquiposService } from '../equipos/equipos.service';
import type { IdentidadService } from '../identidad/identidad.service';
import type { MembresiasService } from '../identidad/membresias.service';
import type { Jugador, JugadoresService } from '../jugadores/jugadores.service';
import type { AlineacionService } from '../partidos/alineacion.service';
import { CachePartidoVivoService } from '../partidos/cache-partido-vivo.service';
import type { Partido } from '../partidos/partido.mapper';
import type { PartidosService } from '../partidos/partidos.service';
import type { TiemposService } from '../partidos/tiempos.service';
import type { ResumenService } from '../resumen/resumen.service';
import {
  CargarFlujo,
  CLAVE_PARTIDO_ID_CARGA,
  idsPorDorsalONombre,
  parsearMarcador,
} from './cargar.flujo';
import { ColaEventosEnVivoService } from './cola-eventos-vivo.service';
import type { EventoCargado, EventosService } from './eventos.service';
import {
  ID_AGREGAR_ASISTENCIA,
  ID_CAMBIAR_JUGADOR,
  ID_ES_OTRO,
  ID_FINALIZAR_PARTIDO,
  ID_GOL_PENAL,
  ID_GOL_TIRO_LIBRE,
  ID_SI,
  ID_SIN_ASISTENCIA,
  PREFIJO_EVENTO,
  PREFIJO_JUGADOR,
} from './mensajes';
import type { NotaJugador } from './puntaje';

describe('parsearMarcador', () => {
  it('entiende las formas en que se escribe un resultado', () => {
    expect(parsearMarcador('3-1')).toEqual({ propio: 3, rival: 1 });
    expect(parsearMarcador('3 a 1')).toEqual({ propio: 3, rival: 1 });
    expect(parsearMarcador(' 0:0 ')).toEqual({ propio: 0, rival: 0 });
  });

  it('rechaza lo que no es un marcador', () => {
    expect(parsearMarcador('falta un gol')).toBeNull();
    expect(parsearMarcador('3')).toBeNull();
    expect(parsearMarcador('1-2-3')).toBeNull();
    expect(parsearMarcador(undefined)).toBeNull();
    // Un dorsal pegado o una fecha darían números absurdos.
    expect(parsearMarcador('120-3')).toBeNull();
  });
});

describe('idsPorDorsalONombre', () => {
  // Dato estructurado real, no la etiqueta ya renderizada del botón: es
  // justo lo que este fix cambia (antes se parseaba "Jacob #10" de vuelta).
  const jugadores = [
    { id: 'jg:jacob', nombre: 'Jacob', dorsal: 10 },
    { id: 'jg:andres', nombre: 'Andrés', dorsal: 7 },
    { id: 'jg:sin-dorsal', nombre: 'Samuel', dorsal: null },
  ];

  it('resuelve por dorsal, separados por coma', () => {
    expect(idsPorDorsalONombre('10, 7', jugadores)).toEqual({
      ids: ['jg:jacob', 'jg:andres'],
      sinReconocer: [],
    });
  });

  it('resuelve por nombre exacto (sin mayúsculas) como respaldo', () => {
    expect(idsPorDorsalONombre('jacob, ANDRÉS', jugadores)).toEqual({
      ids: ['jg:jacob', 'jg:andres'],
      sinReconocer: [],
    });
  });

  it('resuelve a alguien sin dorsal por nombre', () => {
    expect(idsPorDorsalONombre('samuel', jugadores)).toEqual({
      ids: ['jg:sin-dorsal'],
      sinReconocer: [],
    });
  });

  it('un cero a la izquierda igual matchea el dorsal (compara números, no el texto renderizado)', () => {
    expect(idsPorDorsalONombre('07', jugadores)).toEqual({
      ids: ['jg:andres'],
      sinReconocer: [],
    });
  });

  it('marca los tokens que no matchean a nadie en sinReconocer, sin descartar los que sí', () => {
    expect(idsPorDorsalONombre('10, 99, jacob', jugadores)).toEqual({
      ids: ['jg:jacob'],
      sinReconocer: ['99'],
    });
  });

  it('no repite un id ya resuelto por otro token', () => {
    expect(idsPorDorsalONombre('10, jacob', jugadores)).toEqual({
      ids: ['jg:jacob'],
      sinReconocer: [],
    });
  });

  it('devuelve null si no reconoce a nadie', () => {
    expect(idsPorDorsalONombre('99, nadie', jugadores)).toBeNull();
    expect(idsPorDorsalONombre('', jugadores)).toBeNull();
  });
});

describe('CargarFlujo — atajos rápidos y Carta MVP', () => {
  const partidoVivo: Partido = {
    id: 'p1',
    equipoId: 'e1',
    rival: 'Tigres',
    fecha: '2026-12-11',
    competenciaId: 'c1',
    competenciaNombre: 'Colombia Soccer Cup',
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
  };

  const plantilla: Jugador[] = [
    {
      id: 'arq1',
      nombre: 'Tomás',
      dorsal: 1,
      activo: true,
      posicion: 'arquero',
      fechaNacimiento: null,
      pesoKg: null,
      estaturaCm: null,
    },
    {
      id: 'def1',
      nombre: 'Liam Barrios',
      dorsal: 3,
      activo: true,
      posicion: 'defensa',
      fechaNacimiento: null,
      pesoKg: null,
      estaturaCm: null,
    },
  ];

  function crearFlujo(alFinal: MensajeAdicional[] = []) {
    const registrar = jest
      .fn()
      .mockImplementation((sol: { tipo: string; jugadorId: string | null }) => {
        const jug = plantilla.find((j) => j.id === sol.jugadorId) ?? null;
        const evento: EventoCargado = {
          id: 'ev-100',
          tipo: sol.tipo as EventoCargado['tipo'],
          equipoOrigen: 'propio',
          jugadorId: sol.jugadorId,
          jugadorNombre: jug?.nombre ?? null,
          jugadorDorsal: jug?.dorsal ?? null,
          jugadorPosicion: jug?.posicion ?? null,
          jugadorEntraId: null,
          jugadorEntraNombre: null,
          jugadorEntraDorsal: null,
          tiempo: 1,
          minutoCalculado: 20,
          reportadoPor: 'u1',
          reportanteNombre: 'Carlos',
          creadoEn: new Date(),
        };

        return Promise.resolve({
          tipo: 'registrado' as const,
          evento,
          partido: partidoVivo,
          marcador: { propio: 1, rival: 0 },
        });
      });

    const reasignarJugador = jest.fn().mockResolvedValue({
      tipo: 'reasignado' as const,
      evento: {
        id: 'ev-100',
        tipo: 'atajada' as const,
        equipoOrigen: 'propio' as const,
        jugadorId: 'def1',
        jugadorNombre: 'Liam Barrios',
        jugadorDorsal: 3,
        jugadorPosicion: 'defensa' as const,
        jugadorEntraId: null,
        jugadorEntraNombre: null,
        jugadorEntraDorsal: null,
        tiempo: 1,
        minutoCalculado: 20,
        reportadoPor: 'u1',
        reportanteNombre: 'Carlos',
        creadoEn: new Date(),
      },
      marcador: { propio: 1, rival: 0 },
    });

    const mvp: NotaJugador = {
      jugadorId: 'def1',
      nombre: 'Liam Barrios',
      dorsal: 3,
      posicion: 'defensa',
      puntosBrutos: 2.3,
      nota: 8.3,
      minutos: 50,
      goles: 1,
      asistencias: 0,
      amarillas: 0,
      rojas: 0,
      autogoles: 0,
      recuperaciones: 3,
      rechazos: 1,
      bloqueos: 2,
      salidasCentro: 0,
      regates: 0,
      tirosAlArco: 1,
      tirosAfuera: 0,
      pases: 5,
      faltasRecibidas: 0,
      faltasCometidas: 0,
      atajadas: 0,
      penalesAtajados: 0,
      golesPenal: 0,
      golesTiroLibre: 0,
    };

    const cierreDelPartido = jest.fn().mockResolvedValue({
      resumen: '🏆 Resumen del partido',
      notas: [mvp],
    });

    const flujo = new CargarFlujo(
      {
        obtener: jest.fn().mockResolvedValue(partidoVivo),
        cerrar: jest.fn().mockResolvedValue({
          tipo: 'cerrado' as const,
          partido: { ...partidoVivo, estado: 'cerrado' as const },
          alFinal,
        }),
      } as unknown as PartidosService,
      {
        asegurarTiempoEnCurso: jest.fn().mockResolvedValue({
          tipo: 'en_curso' as const,
          partido: partidoVivo,
          recienIniciado: false,
        }),
        contextoDeCarga: jest
          .fn()
          .mockResolvedValue({ tiempo: 1, minuto: { minuto: 20, adicion: 0, baseMostrada: 20 } }),
      } as unknown as TiemposService,
      { registrar, reasignarJugador } as unknown as EventosService,
      { listar: jest.fn().mockResolvedValue(plantilla) } as unknown as JugadoresService,
      {} as unknown as EquiposService,
      {
        enCanchaDe: jest.fn().mockResolvedValue(new Set(['arq1', 'def1'])),
      } as unknown as AlineacionService,
      {
        equiposDe: jest.fn().mockResolvedValue([{ equipoId: 'e1', rol: 'editor' }]),
        puedeEscribir: jest.fn().mockResolvedValue(true),
      } as unknown as MembresiasService,
      {
        generar: jest.fn().mockResolvedValue('🏆 Resumen del partido'),
        cierreDelPartido,
      } as unknown as ResumenService,
    );

    const pasos = new Map<string, Paso>(flujo.construir().pasos.map((p) => [p.id, p]));
    const ctxCon = (datos: Record<string, unknown>, seleccionId?: string): ContextoFlujo => ({
      mensaje: seleccionDePrueba(seleccionId ?? ''),
      usuarioId: 'u1',
      datos: {
        [CLAVE_EQUIPO_ID]: 'e1',
        [CLAVE_EQUIPO_NOMBRE]: 'Ringo Amaya',
        [CLAVE_PARTIDO_ID_CARGA]: 'p1',
        ...datos,
      },
    });

    return { pasos, ctxCon, registrar, reasignarJugador, cierreDelPartido };
  }

  it('Atajo 1 y 2: muestra [Penal] y [Tiro libre] en la primera fila de Gol y ofrece [+ Agregar asistencia] tras guardarlo', async () => {
    const { pasos, ctxCon, registrar } = crearFlujo();
    const pasoJugador = pasos.get('jugador')!;
    const pasoAsistencia = pasos.get('asistencia-gol')!;

    // Entrar al selector de jugador con Gol propio.
    const entrada = await pasoJugador.entrar(ctxCon({ tipoEvento: 'gol', origenEvento: 'propio' }));
    expect('respuesta' in entrada && entrada.respuesta.botones?.slice(0, 2)).toEqual([
      { id: ID_GOL_PENAL, texto: 'Penal' },
      { id: ID_GOL_TIRO_LIBRE, texto: 'Tiro libre' },
    ]);

    // Tocar [Penal] alterna el subtipo a gol_penal.
    const ctxPenal = ctxCon({ tipoEvento: 'gol', origenEvento: 'propio' }, ID_GOL_PENAL);
    const trasPenal = await pasoJugador.recibir!(ctxPenal);
    expect(trasPenal.tipo).toBe('repetir');
    expect(ctxPenal.datos.tipoEvento).toBe('gol_penal');

    // Tocar al jugador guarda gol_penal y pasa a ofrecer asistencia.
    const ctxGuardar = ctxCon(ctxPenal.datos, `${PREFIJO_JUGADOR}def1`);
    const trasGol = await pasoJugador.recibir!(ctxGuardar);
    expect(registrar).toHaveBeenCalledWith(
      expect.objectContaining({ tipo: 'gol_penal', jugadorId: 'def1' }),
    );
    expect(trasGol).toMatchObject({ tipo: 'ir', pasoId: 'asistencia-gol' });

    // Confirmación del gol ofrece [+ Agregar asistencia] | [Sin asistencia].
    const datosAsist = trasGol.tipo === 'ir' ? (trasGol.datos ?? {}) : {};
    const entradaAsist = await pasoAsistencia.entrar(ctxCon(datosAsist));
    expect('respuesta' in entradaAsist && entradaAsist.respuesta.botones).toEqual([
      { id: ID_AGREGAR_ASISTENCIA, texto: '+ Agregar asistencia' },
      { id: ID_SIN_ASISTENCIA, texto: 'Sin asistencia' },
    ]);

    // Tocar [+ Agregar asistencia] abre directo el selector de jugadores para asistencia.
    const irAsist = await pasoAsistencia.recibir!(ctxCon(datosAsist, ID_AGREGAR_ASISTENCIA));
    expect(irAsist.tipo).toBe('ir');
    if (irAsist.tipo === 'ir') {
      expect(irAsist.pasoId).toBe('jugador');
      expect(irAsist.datos).toMatchObject({ tipoEvento: 'asistencia', origenEvento: 'propio' });
    }
  });

  it('Atajo 3: auto-asigna Atajada/Salida al único arquero en cancha y permite cambiar jugador', async () => {
    const { pasos, ctxCon, registrar, reasignarJugador } = crearFlujo();
    const pasoPanel = pasos.get('panel')!;
    const pasoCambiar = pasos.get('cambiar-jugador')!;

    // Tocar Atajada con 1 solo arquero en cancha registra directo a arq1.
    const trasAtajada = await pasoPanel.recibir!(ctxCon({}, `${PREFIJO_EVENTO}atajada`));
    expect(registrar).toHaveBeenCalledWith(
      expect.objectContaining({ tipo: 'atajada', jugadorId: 'arq1' }),
    );
    expect(trasAtajada.tipo).toBe('ir');
    if (trasAtajada.tipo === 'ir') {
      expect(trasAtajada.pasoId).toBe('panel');
      expect(trasAtajada.datos).toMatchObject({ eventoReasignableId: 'ev-100' });
    }

    // Al dibujar el panel aparece el botón [🔄 Cambiar jugador].
    const datosPanel = trasAtajada.tipo === 'ir' ? (trasAtajada.datos ?? {}) : {};
    const entradaPanel = await pasoPanel.entrar(ctxCon(datosPanel));
    expect(
      'respuesta' in entradaPanel &&
        entradaPanel.respuesta.botones?.some((b) => b.id === ID_CAMBIAR_JUGADOR),
    ).toBe(true);

    // Tocar [Cambiar jugador] y elegir al defensa reasigna el evento.
    const irCambiar = await pasoPanel.recibir!(ctxCon(datosPanel, ID_CAMBIAR_JUGADOR));
    expect(irCambiar).toMatchObject({ tipo: 'ir', pasoId: 'cambiar-jugador' });

    const trasReasignar = await pasoCambiar.recibir!(
      ctxCon({ eventoReasignableId: 'ev-100' }, `${PREFIJO_JUGADOR}def1`),
    );
    expect(reasignarJugador).toHaveBeenCalledWith('p1', 'ev-100', 'def1');
    expect(trasReasignar).toMatchObject({ tipo: 'ir', pasoId: 'panel' });
  });

  it('pasoCambiarJugador rechaza un jugador que no está en cancha sin invocar reasignarJugador', async () => {
    const { pasos, ctxCon, reasignarJugador } = crearFlujo();
    const pasoCambiar = pasos.get('cambiar-jugador')!;

    const resultado = await pasoCambiar.recibir!(
      ctxCon({ eventoReasignableId: 'ev-100' }, `${PREFIJO_JUGADOR}ajeno-999`),
    );

    expect(resultado.tipo).toBe('repetir');
    expect(reasignarJugador).not.toHaveBeenCalled();
  });

  it('conserva el botón Cambiar jugador cuando una atajada auto-asignada pasa por confirmación de duplicado', async () => {
    const { pasos, ctxCon, registrar } = crearFlujo();
    const pasoPanel = pasos.get('panel')!;
    const pasoDuplicado = pasos.get('duplicado')!;

    registrar.mockResolvedValueOnce({
      tipo: 'posible_duplicado' as const,
      reciente: {
        id: 'ev-prev',
        tipo: 'atajada' as const,
        equipoOrigen: 'propio' as const,
        jugadorId: 'arq1',
        jugadorNombre: 'Tomás',
        jugadorDorsal: 1,
        jugadorPosicion: 'arquero' as const,
        jugadorEntraId: null,
        jugadorEntraNombre: null,
        jugadorEntraDorsal: null,
        tiempo: 1,
        minutoCalculado: 20,
        reportadoPor: 'u2',
        reportanteNombre: 'Otro papá',
        creadoEn: new Date(),
      },
    });

    const dup = await pasoPanel.recibir!(ctxCon({}, `${PREFIJO_EVENTO}atajada`));
    expect(dup).toMatchObject({ tipo: 'ir', pasoId: 'duplicado' });

    const datosDup = dup.tipo === 'ir' ? (dup.datos ?? {}) : {};
    const confirmado = await pasoDuplicado.recibir!(ctxCon(datosDup, ID_ES_OTRO));

    expect(confirmado.tipo).toBe('ir');
    if (confirmado.tipo === 'ir') {
      expect(confirmado.pasoId).toBe('panel');
      expect(confirmado.datos).toMatchObject({ eventoReasignableId: 'ev-100' });
    }
  });

  it('pasoAsistenciaGol despacha botones de control de paneles viejos y repite ante texto desconocido', async () => {
    const { pasos, ctxCon } = crearFlujo();
    const pasoAsistencia = pasos.get('asistencia-gol')!;

    const control = await pasoAsistencia.recibir!(ctxCon({}, ID_FINALIZAR_PARTIDO));
    expect(control).toMatchObject({ tipo: 'ir', pasoId: 'fin-partido' });

    const desconocido = await pasoAsistencia.recibir!(ctxCon({}, 'texto-cualquiera'));
    expect(desconocido.tipo).toBe('repetir');
  });

  it('La invitación a subir fotos sale de última, después de la Carta MVP', async () => {
    const invitacion = {
      texto: '📸 ¿Tomaste fotos del partido?',
      botones: [{ id: 'subir', texto: 'Subir fotos', url: 'https://panel.prueba/a' }],
    };
    const { pasos, ctxCon } = crearFlujo([invitacion]);
    const cierre = await pasos.get('fin-partido')!.recibir!(ctxCon({}, ID_SI));

    expect(cierre.tipo === 'finalizar' && cierre.respuesta?.adicionales).toEqual([
      { texto: '🏆 Resumen del partido' },
      expect.objectContaining({ texto: expect.stringMatching(/^⭐ Figura del partido/) as string }),
      invitacion,
    ]);
  });

  it('Al confirmar finalizar partido consulta cierreDelPartido una sola vez y envía resumen + Carta MVP', async () => {
    const { pasos, ctxCon, cierreDelPartido } = crearFlujo();
    const pasoFin = pasos.get('fin-partido')!;

    const cierre = await pasoFin.recibir!(ctxCon({}, ID_SI));

    expect(cierreDelPartido).toHaveBeenCalledTimes(1);
    expect(cierre.tipo).toBe('finalizar');
    if (cierre.tipo !== 'finalizar' || !cierre.respuesta) return;

    expect(cierre.respuesta.texto).toBe('Partido cerrado ✅');
    expect(cierre.respuesta.adicionales).toHaveLength(2);
    expect(cierre.respuesta.adicionales?.[0].texto).toBe('🏆 Resumen del partido');
    expect(cierre.respuesta.adicionales?.[1].foto?.nombre).toBe('Yako - MVP - Liam Barrios.png');
    expect(cierre.respuesta.adicionales?.[1].foto?.contenido.subarray(0, 8).toString('hex')).toBe(
      '89504e470d0a1a0a',
    );
  });

  it('Con caché caliente y cola optimista (Opción B): Toque 1 y Toque 2 evitan consultas a Postgres y usan 2 columnas', async () => {
    const cache = new CacheRapidaService(undefined, { habilitada: true });
    const cachePartido = new CachePartidoVivoService(cache);
    const asegurarTiempoEnCurso = jest.fn();
    const listarJugadores = jest.fn().mockResolvedValue(plantilla);
    const enCanchaDe = jest.fn().mockResolvedValue(new Set(['arq1', 'def1']));
    const registrarBd = jest.fn().mockResolvedValue({
      tipo: 'registrado' as const,
      evento: { id: 'ev-opt' },
      partido: partidoVivo,
      marcador: { propio: 1, rival: 0 },
    });
    const cola = new ColaEventosEnVivoService(
      { registrar: registrarBd } as unknown as EventosService,
      cachePartido,
      undefined,
      { asincrono: true, retrasosReintentoMs: [] },
    );

    await cachePartido.guardarEstado('p1', {
      partido: partidoVivo,
      tiempos: [{ numero: 1, iniciadoEn: partidoVivo.tiempoIniciadoEn!, finalizadoEn: null }],
    });
    await cachePartido.guardarPlantilla('e1', plantilla);
    await cachePartido.guardarEnCancha('p1', new Set(['arq1', 'def1']));

    const flujo = new CargarFlujo(
      { obtener: jest.fn().mockResolvedValue(partidoVivo) } as unknown as PartidosService,
      { asegurarTiempoEnCurso } as unknown as TiemposService,
      { registrar: registrarBd } as unknown as EventosService,
      { listar: listarJugadores } as unknown as JugadoresService,
      {} as unknown as EquiposService,
      { enCanchaDe } as unknown as AlineacionService,
      {
        equiposDe: jest.fn().mockResolvedValue([{ equipoId: 'e1', rol: 'editor' }]),
        puedeEscribir: jest.fn().mockResolvedValue(true),
      } as unknown as MembresiasService,
      { generar: jest.fn() } as unknown as ResumenService,
      cachePartido,
      cola,
      { nombreEnCache: () => 'Carlos' } as unknown as IdentidadService,
    );

    const pasos = new Map<string, Paso>(flujo.construir().pasos.map((p) => [p.id, p]));
    const ctx = (datos: Record<string, unknown>, seleccionId?: string): ContextoFlujo => ({
      mensaje: { ...seleccionDePrueba(seleccionId ?? ''), mensajeOrigenId: 'msg-55' },
      usuarioId: 'u1',
      datos: {
        [CLAVE_EQUIPO_ID]: 'e1',
        [CLAVE_EQUIPO_NOMBRE]: 'Ringo Amaya',
        [CLAVE_PARTIDO_ID_CARGA]: 'p1',
        ...datos,
      },
    });

    // Toque 1: evento con reloj ya en curso en caché → 0 llamadas a asegurarTiempoEnCurso.
    const irJugador = await pasos.get('panel')!.recibir!(ctx({}, `${PREFIJO_EVENTO}recuperacion`));
    expect(irJugador).toMatchObject({ tipo: 'ir', pasoId: 'jugador' });
    expect(asegurarTiempoEnCurso).not.toHaveBeenCalled();

    // Entrar al selector de jugadores usa plantilla+enCancha de caché, 2 columnas y dorsal destacado.
    const entradaJugador = await pasos
      .get('jugador')!
      .entrar(ctx({ tipoEvento: 'recuperacion', origenEvento: 'propio' }));
    expect(listarJugadores).not.toHaveBeenCalled();
    expect(enCanchaDe).not.toHaveBeenCalled();
    expect('respuesta' in entradaJugador && entradaJugador.respuesta.columnas).toBe(2);
    expect('respuesta' in entradaJugador && entradaJugador.respuesta.botones?.[0].texto).toBe(
      '𝟭 · Tomás',
    );

    // Alternar Penal edita el mensaje en sitio.
    const ctxPenal = ctx({ tipoEvento: 'gol', origenEvento: 'propio' }, ID_GOL_PENAL);
    const trasPenal = await pasos.get('jugador')!.recibir!(ctxPenal);
    expect(trasPenal.tipo).toBe('repetir');
    if (trasPenal.tipo === 'repetir') {
      expect(trasPenal.respuesta.editarMensajeId).toBe('msg-55');
    }

    // Toque 2: registrar evento por vía optimista responde de inmediato y persiste al drenar.
    const trasJugador = await pasos.get('jugador')!.recibir!(
      ctx({ tipoEvento: 'recuperacion', origenEvento: 'propio' }, `${PREFIJO_JUGADOR}def1`),
    );
    expect(trasJugador).toMatchObject({ tipo: 'ir', pasoId: 'panel' });
    await cola.drenar('p1');
    expect(registrarBd).toHaveBeenCalledTimes(1);
  });
});
