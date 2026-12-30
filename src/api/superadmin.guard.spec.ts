import {
  type ExecutionContext,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { AdminService } from './admin.service';
import type { SesionActiva } from './sesiones.service';
import { SuperadminGuard } from './superadmin.guard';

function contextoConSesion(sesion?: SesionActiva): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ sesion }),
    }),
  } as unknown as ExecutionContext;
}

describe('SuperadminGuard', () => {
  const esSuperadmin = jest.fn<Promise<boolean>, [string]>();
  const guard = new SuperadminGuard({ esSuperadmin } as unknown as AdminService);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('responde 401 si no hay sesión', async () => {
    await expect(guard.canActivate(contextoConSesion(undefined))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('responde 404 para sesiones de invitado temporal', async () => {
    await expect(
      guard.canActivate(
        contextoConSesion({
          id: 's1',
          usuarioId: 'u1',
          cara: 'academia',
          venceEn: new Date(),
          equipoInvitadoId: 'eq1',
          conPasskey: true,
        }),
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(esSuperadmin).not.toHaveBeenCalled();
  });

  it('responde 404 si el usuario no es superadmin', async () => {
    esSuperadmin.mockResolvedValue(false);
    await expect(
      guard.canActivate(
        contextoConSesion({
          id: 's1',
          usuarioId: 'u-normal',
          cara: 'academia',
          venceEn: new Date(),
          conPasskey: true,
        }),
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('responde 403 si es superadmin pero entró sin passkey', async () => {
    esSuperadmin.mockResolvedValue(true);
    await expect(
      guard.canActivate(
        contextoConSesion({
          id: 's1',
          usuarioId: 'u-super',
          cara: 'academia',
          venceEn: new Date(),
          conPasskey: false,
        }),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('permite el paso a un superadmin autenticado con passkey', async () => {
    esSuperadmin.mockResolvedValue(true);
    await expect(
      guard.canActivate(
        contextoConSesion({
          id: 's1',
          usuarioId: 'u-super',
          cara: 'academia',
          venceEn: new Date(),
          conPasskey: true,
        }),
      ),
    ).resolves.toBe(true);
  });
});
