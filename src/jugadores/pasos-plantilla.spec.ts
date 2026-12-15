import type { ContextoFlujo, Paso, Transicion } from '../conversacion/flow.types';
import { textoDePrueba } from '../channels/testing/fake.adapter';
import type { EquiposService } from '../equipos/equipos.service';
import type { JugadoresService } from './jugadores.service';
import { CLAVE_ALTAS, pasoCargarPlantilla } from './pasos-plantilla';

const crear = jest
  .fn<Promise<unknown>, [string, string, number | undefined]>()
  .mockImplementation((_equipoId, nombre, dorsal) =>
    Promise.resolve({ id: 'j1', nombre, dorsal: dorsal ?? null, activo: true }),
  );
const buscarVariosEnAcademia = jest.fn().mockResolvedValue([]);
// Sin nadie ya en la plantilla por defecto: los tests que sí lo necesitan
// pisan este mock puntualmente.
const buscarPorNombreEnEquipo = jest.fn().mockResolvedValue(null);
const reactivar = jest.fn().mockResolvedValue(true);

const jugadoresFalsos = {
  crear,
  buscarVariosEnAcademia,
  buscarPorNombreEnEquipo,
  reactivar,
} as unknown as JugadoresService;

// Sin academia (equipo desconocido en este equipo falso): el paso no debe
// intentar el aviso de duplicado, solo el alta normal.
const equiposFalsos = { obtener: jest.fn().mockResolvedValue(null) } as unknown as EquiposService;

const contexto = (texto: string): ContextoFlujo => ({
  mensaje: textoDePrueba(texto),
  datos: { equipoId: 'eq1', [CLAVE_ALTAS]: 0 },
  usuarioId: 'u1',
});

describe('pasoCargarPlantilla', () => {
  beforeEach(() => jest.clearAllMocks());

  const paso = (puedeEscribir?: () => Promise<boolean>): Paso =>
    pasoCargarPlantilla('plantilla', jugadoresFalsos, equiposFalsos, {
      claveEquipoId: 'equipoId',
      alTerminar: () => ({ tipo: 'finalizar', respuesta: { texto: 'terminado' } }),
      puedeEscribir,
    });

  /** Entrega un texto al paso, fallando claro si el paso no espera respuesta. */
  const decir = (texto: string, puedeEscribir?: () => Promise<boolean>): Promise<Transicion> => {
    const actual = paso(puedeEscribir);

    if (!actual.recibir) throw new Error('el paso no recibe mensajes');

    return actual.recibir(contexto(texto));
  };

  it('termina con /listo', async () => {
    const t = await decir('/listo');

    expect(t).toMatchObject({ tipo: 'finalizar' });
  });

  it('termina con la forma de grupo /listo@YakoBot', async () => {
    // Telegram agrega el @bot en los grupos. Comparando el texto crudo, esto
    // se guardaba como un jugador llamado "/listo@YakoBot" y no había forma
    // de salir del paso.
    const t = await decir('/listo@YakoBot');

    expect(t).toMatchObject({ tipo: 'finalizar' });
    expect(crear).not.toHaveBeenCalled();
  });

  it('no da de alta a nadie cuyo nombre empiece por barra', async () => {
    const t = await decir('/saltar');

    expect(t.tipo).toBe('repetir');
    expect(crear).not.toHaveBeenCalled();
  });

  it('da de alta un jugador normal', async () => {
    const t = await decir('Jacob, 10');

    expect(t.tipo).toBe('repetir');
    expect(crear).toHaveBeenCalledWith('eq1', 'Jacob', 10);
  });

  it('corta si el permiso se revocó a mitad del flujo', async () => {
    const t = await decir('Jacob, 10', () => Promise.resolve(false));

    expect(t).toMatchObject({ tipo: 'finalizar' });
    expect(crear).not.toHaveBeenCalled();
  });

  it('avisa (sin bloquear) si ya existe alguien con ese nombre en otro equipo de la academia', async () => {
    const equiposConAcademia = {
      obtener: jest.fn().mockResolvedValue({ academiaId: 'ac1' }),
    } as unknown as EquiposService;
    const buscarVariosEnAcademiaConMatch = jest
      .fn()
      .mockResolvedValue([{ jugadorId: 'jOtro', nombre: 'Jacob', equipoNombre: 'Sub-9' }]);
    const jugadoresConMatch = {
      crear,
      buscarVariosEnAcademia: buscarVariosEnAcademiaConMatch,
      buscarPorNombreEnEquipo,
      reactivar,
    } as unknown as JugadoresService;

    const paso2 = pasoCargarPlantilla('plantilla', jugadoresConMatch, equiposConAcademia, {
      claveEquipoId: 'equipoId',
      alTerminar: () => ({ tipo: 'finalizar', respuesta: { texto: 'terminado' } }),
    });

    if (!paso2.recibir) throw new Error('el paso no recibe mensajes');
    const t = await paso2.recibir(contexto('Jacob, 10'));

    expect(crear).toHaveBeenCalledWith('eq1', 'Jacob', 10);
    expect(buscarVariosEnAcademiaConMatch).toHaveBeenCalledWith('ac1', ['Jacob'], 'eq1', {
      incluirInactivosEnAcademia: true,
    });
    if (t.tipo !== 'repetir') throw new Error('esperaba repetir');
    expect(t.respuesta.texto).toContain('❓');
    expect(t.respuesta.texto).toContain('Sub-9');
    // El aviso no bloquea el alta: el jugador queda agregado igual.
    expect(t.respuesta.texto).toContain('✅');
  });

  it('no crea de nuevo a alguien que ya está en la plantilla de este equipo', async () => {
    buscarPorNombreEnEquipo.mockResolvedValue({
      id: 'jExistente',
      nombre: 'Jacob',
      dorsal: 10,
      activo: true,
    });

    const t = await decir('Jacob, 10');

    expect(crear).not.toHaveBeenCalled();
    expect(reactivar).not.toHaveBeenCalled();
    if (t.tipo !== 'repetir') throw new Error('esperaba repetir');
    expect(t.respuesta.texto).toContain('#10 Jacob ya estaba en la plantilla');
  });

  it('reactiva, en vez de duplicar, a alguien que estaba de baja en este equipo', async () => {
    buscarPorNombreEnEquipo.mockResolvedValue({
      id: 'jBaja',
      nombre: 'Jacob',
      dorsal: 10,
      activo: false,
    });

    const t = await decir('Jacob, 10');

    expect(crear).not.toHaveBeenCalled();
    expect(reactivar).toHaveBeenCalledWith('eq1', 'jBaja');
    if (t.tipo !== 'repetir') throw new Error('esperaba repetir');
    expect(t.respuesta.texto).toContain('#10 Jacob estaba de baja');
    // Reactivar sí cuenta para el total, aunque no sea una ficha nueva.
    expect(t.datos?.[CLAVE_ALTAS]).toBe(1);
  });

  it('cruza fecha de nacimiento: avisa si coincide y descarta si las fechas son distintas', async () => {
    const equiposConAcademia = {
      obtener: jest.fn().mockResolvedValue({ academiaId: 'ac1' }),
    } as unknown as EquiposService;
    const crearConFecha = jest
      .fn()
      .mockImplementation(
        (
          _equipoId: string,
          nombre: string,
          dorsal?: number,
          _p?: string,
          _tx?: unknown,
          fechaNacimiento?: string,
        ) =>
          Promise.resolve({
            id: 'j-nuevo',
            personaId: 'p-nuevo',
            nombre,
            dorsal: dorsal ?? null,
            activo: true,
            fechaNacimiento: fechaNacimiento ?? null,
          }),
      );
    const buscarVarios = jest.fn().mockResolvedValue([
      {
        jugadorId: 'jOtro',
        personaId: 'p-otro',
        nombre: 'Mateo',
        dorsal: 9,
        fechaNacimiento: '2015-05-12',
        equipoId: 'eq-otro',
        equipoNombre: 'Sub-11',
        coincidencia: 'nombre_y_fecha',
      },
    ]);
    const jugadoresMock = {
      crear: crearConFecha,
      buscarVariosEnAcademia: buscarVarios,
      buscarPorNombreEnEquipo: jest.fn().mockResolvedValue(null),
      reactivar,
    } as unknown as JugadoresService;
    const alDetectarDuplicados = jest
      .fn()
      .mockResolvedValue({ botones: [{ id: 'pl:fd:0', texto: '🔀 Fusionar Mateo' }] });

    const pasoDup = pasoCargarPlantilla('plantilla', jugadoresMock, equiposConAcademia, {
      claveEquipoId: 'equipoId',
      alTerminar: () => ({ tipo: 'finalizar', respuesta: { texto: 'terminado' } }),
      alDetectarDuplicados,
    });

    if (!pasoDup.recibir) throw new Error('el paso no recibe mensajes');

    // Misma fecha → avisa con coincidencia de fecha y ofrece botón de fusión.
    const tIgual = await pasoDup.recibir(contexto('Mateo, 10, 12/05/2015'));
    if (tIgual.tipo !== 'repetir') throw new Error('esperaba repetir');
    expect(tIgual.respuesta.texto).toContain('misma fecha de nacimiento');
    expect(tIgual.respuesta.botones).toEqual([{ id: 'pl:fd:0', texto: '🔀 Fusionar Mateo' }]);
    expect(alDetectarDuplicados).toHaveBeenCalledTimes(1);

    // Fecha distinta → NO avisa falso positivo ni muestra botón de fusión.
    alDetectarDuplicados.mockClear();
    const tDistinta = await pasoDup.recibir(contexto('Mateo, 11, 20/08/2017'));
    if (tDistinta.tipo !== 'repetir') throw new Error('esperaba repetir');
    expect(tDistinta.respuesta.texto).not.toContain('❓');
    expect(tDistinta.respuesta.botones).toBeUndefined();
    expect(alDetectarDuplicados).not.toHaveBeenCalled();
  });
});
