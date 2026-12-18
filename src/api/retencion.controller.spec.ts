import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { AccesoService } from './acceso.service';
import { RetencionApiController } from './retencion.controller';
import type { SesionActiva } from './sesiones.service';
import type { RetencionService } from '../retencion/retencion.service';

const ACADEMIA_ID = '11111111-1111-4111-8111-111111111111';
const SEMAFORO_ID = '22222222-2222-4222-8222-222222222222';
const EQUIPO_ID = '33333333-3333-4333-8333-333333333333';

function sesionAdmin(parcial: Partial<SesionActiva> = {}): SesionActiva {
  return {
    id: 's1',
    usuarioId: 'u-admin',
    cara: 'academia',
    equipoInvitadoId: null,
    ...parcial,
  } as SesionActiva;
}

describe('RetencionApiController', () => {
  const exigirAcademia = jest.fn().mockResolvedValue(undefined);
  const exigirEscritura = jest.fn().mockResolvedValue(undefined);
  const resumenAcademia = jest.fn().mockResolvedValue({
    conteo: { rojo: 1, amarillo: 2, verde: 5, salidaProgramada: 0, total: 8 },
  });
  const listarFamilias = jest.fn().mockResolvedValue([]);
  const detalleFamilia = jest.fn().mockResolvedValue({ id: SEMAFORO_ID });
  const registrarSeguimiento = jest.fn().mockResolvedValue({
    id: 'seg1',
    nota: 'Hablé con mamá',
    creadoEn: '2026-12-16T00:00:00.000Z',
  });
  const recalcularAcademia = jest
    .fn()
    .mockResolvedValue({ familiasEvaluadas: 8, enRojo: 1, enAmarillo: 2, avisosEnviados: 0 });
  const obtenerConfiguracion = jest.fn().mockResolvedValue({ activo: true, maxPreguntasMes: 2 });
  const actualizarConfiguracion = jest.fn().mockResolvedValue({ activo: true, maxPreguntasMes: 3 });

  const accesoMock = { exigirAcademia, exigirEscritura } as unknown as AccesoService;
  const retencionMock = {
    resumenAcademia,
    listarFamilias,
    detalleFamilia,
    registrarSeguimiento,
    recalcularAcademia,
    obtenerConfiguracion,
    actualizarConfiguracion,
  } as unknown as RetencionService;

  const controller = new RetencionApiController(accesoMock, retencionMock);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('bloquea cuentas de familia e invitados con 403', async () => {
    await expect(
      controller.resumen(sesionAdmin({ cara: 'familia' }), ACADEMIA_ID),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(
      controller.resumen(sesionAdmin({ equipoInvitadoId: EQUIPO_ID }), ACADEMIA_ID),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('valida filtros de color y UUID en listarFamilias', async () => {
    await expect(
      controller.listarFamilias(sesionAdmin(), ACADEMIA_ID, 'azul'),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      controller.listarFamilias(sesionAdmin(), ACADEMIA_ID, 'rojo', 'no-uuid'),
    ).rejects.toBeInstanceOf(BadRequestException);

    await controller.listarFamilias(sesionAdmin(), ACADEMIA_ID, 'rojo', EQUIPO_ID);
    expect(listarFamilias).toHaveBeenCalledWith(ACADEMIA_ID, {
      color: 'rojo',
      equipoId: EQUIPO_ID,
      sedeId: undefined,
    });
  });

  it('exige escritura para registrar seguimiento y actualizar configuración', async () => {
    await controller.registrarSeguimiento(sesionAdmin(), ACADEMIA_ID, SEMAFORO_ID, {
      nota: 'Hablé con la mamá, regresa la otra semana',
    });
    expect(exigirEscritura).toHaveBeenCalledWith('u-admin', ACADEMIA_ID, 'admin', 'retencion');
    expect(registrarSeguimiento).toHaveBeenCalledWith(
      ACADEMIA_ID,
      SEMAFORO_ID,
      'u-admin',
      'Hablé con la mamá, regresa la otra semana',
    );

    await controller.actualizarConfiguracion(sesionAdmin(), ACADEMIA_ID, { maxPreguntasMes: 3 });
    expect(actualizarConfiguracion).toHaveBeenCalledWith(
      ACADEMIA_ID,
      { maxPreguntasMes: 3 },
      'u-admin',
    );
  });
});
