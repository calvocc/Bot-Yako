import type { TypedConfigService } from '../config/config.service';
import type { CorridaDiariaService } from './corrida-diaria.service';
import { RelojTareas } from './reloj-tareas';
import { TareasDiarias } from './tareas-diarias';

const MINUTO = 60_000;
const HORA = 60 * MINUTO;

describe('RelojTareas', () => {
  const cadaHora = jest.fn<Promise<number>, [Date]>();
  const correrDiaria = jest.fn<Promise<unknown>, [string]>();
  let reloj: RelojTareas;

  /** `hora` de Colombia. */
  const arrancar = (hora: string, entorno = { esProduccion: true, secreto: 'x'.repeat(16) }) => {
    jest.setSystemTime(new Date(`2026-12-23T${hora}:00-05:00`));
    const tareas = new TareasDiarias();
    tareas.registrarCadaHora('prueba', cadaHora);
    reloj = new RelojTareas(
      {
        esProduccion: entorno.esProduccion,
        get: () => entorno.secreto,
      } as unknown as TypedConfigService,
      tareas,
      { correr: correrDiaria } as unknown as CorridaDiariaService,
    );
    reloj.onApplicationBootstrap();
  };
  const pasan = (ms: number) => jest.advanceTimersByTimeAsync(ms);
  const vueltas = () => cadaHora.mock.calls.map(([d]) => d.toISOString().slice(11, 16));

  beforeEach(() => {
    jest.useFakeTimers();
    cadaHora.mockReset().mockResolvedValue(0);
    correrDiaria.mockReset().mockResolvedValue({});
  });

  afterEach(async () => {
    await reloj.onModuleDestroy();
    jest.useRealTimers();
  });

  it('da una vuelta a los dos minutos de arrancar y después en cada hora en punto', async () => {
    arrancar('14:20');
    await pasan(MINUTO);
    expect(cadaHora).not.toHaveBeenCalled();
    await pasan(3 * HORA);
    expect(vueltas()).toEqual(['19:22', '20:00', '21:00', '22:00']);
  });

  it('corre la diaria a las 7 de Colombia, una vez por día', async () => {
    arrancar('05:30');
    await pasan(HORA);
    expect(correrDiaria).not.toHaveBeenCalled();
    await pasan(47 * HORA);
    expect(correrDiaria.mock.calls).toEqual([['2026-12-23'], ['2026-12-24']]);
  });

  it('si arranca durante las 7 la recupera, y más tarde no la repite', async () => {
    arrancar('07:40');
    await pasan(2 * HORA);
    expect(correrDiaria).toHaveBeenCalledTimes(1);
    await reloj.onModuleDestroy();

    arrancar('15:00');
    await pasan(5 * HORA);
    expect(correrDiaria).toHaveBeenCalledTimes(1);
  });

  it('si la diaria falla, la reintenta cada hora hasta que sale', async () => {
    correrDiaria.mockRejectedValueOnce(new Error('sin base')).mockRejectedValueOnce(new Error('x'));
    arrancar('06:50');
    await pasan(6 * HORA);
    expect(correrDiaria).toHaveBeenCalledTimes(3);
    expect(cadaHora).toHaveBeenCalledTimes(7);
  });

  it('no la reintenta de noche, y al otro día vuelve a correr', async () => {
    correrDiaria.mockRejectedValue(new Error('sin base'));
    arrancar('06:50');
    await pasan(17 * HORA);
    // De las 7 a las 19.
    expect(correrDiaria).toHaveBeenCalledTimes(13);
    await pasan(8 * HORA);
    expect(correrDiaria).toHaveBeenLastCalledWith('2026-12-24');
  });

  it('nunca encima dos vueltas', async () => {
    let terminar = (): void => undefined;
    cadaHora.mockImplementationOnce(() => new Promise((r) => (terminar = () => r(0))));
    arrancar('14:20');
    await pasan(3 * HORA);
    expect(cadaHora).toHaveBeenCalledTimes(1);
    terminar();
    await pasan(HORA);
    expect(cadaHora).toHaveBeenCalledTimes(2);
  });

  it('al apagarse espera la vuelta a medias y no programa otra', async () => {
    let terminar = (): void => undefined;
    cadaHora.mockImplementationOnce(() => new Promise((r) => (terminar = () => r(0))));
    arrancar('07:10');
    await pasan(3 * MINUTO);
    let apagado = false;
    const cierre = reloj.onModuleDestroy().then(() => (apagado = true));
    await pasan(0);
    expect(apagado).toBe(false);
    terminar();
    await cierre;
    await pasan(5 * HORA);
    expect(cadaHora).toHaveBeenCalledTimes(1);
    expect(correrDiaria).not.toHaveBeenCalled();
  });

  it.each([
    ['fuera de producción', { esProduccion: false, secreto: 'x'.repeat(16) }],
    ['sin TAREAS_SECRETO', { esProduccion: true, secreto: '' }],
  ])('no se enciende %s', async (_, entorno) => {
    arrancar('06:50', entorno);
    await pasan(5 * HORA);
    expect(cadaHora).not.toHaveBeenCalled();
    expect(correrDiaria).not.toHaveBeenCalled();
  });
});

describe('TareasDiarias.registrarUnaVezAlDia', () => {
  it('no repite el mismo día lo que salió bien, y sí lo que falló', async () => {
    const tareas = new TareasDiarias();
    const tarea = jest.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue(2);
    tareas.registrarUnaVezAlDia('recordar', tarea);

    expect((await tareas.correr('2026-12-23')).fallidas).toEqual(['recordar']);
    expect((await tareas.correr('2026-12-23')).resultados).toEqual({ recordar: 2 });
    expect((await tareas.correr('2026-12-23')).resultados).toEqual({ recordar: 0 });
    expect((await tareas.correr('2026-12-24')).resultados).toEqual({ recordar: 2 });
    expect(tarea).toHaveBeenCalledTimes(3);
  });
});
