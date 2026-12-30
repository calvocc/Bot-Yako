import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { AdminService } from './admin.service';
import type { SesionActiva } from './sesiones.service';

interface PedidoConSesion extends Request {
  sesion?: SesionActiva;
}

/**
 * Protege todas las rutas de `/api/v1/admin/*`.
 *
 * Dos condiciones obligatorias:
 * 1. Ser superadmin activo (por `YAKO_SUPERADMINS` o tabla `superadmins`). Si no,
 *    responde 404 para no revelar que las rutas existen.
 * 2. Haber entrado con passkey (huella o rostro). Si entró solo con código de chat,
 *    responde 403 pidiendo verificación con passkey.
 */
@Injectable()
export class SuperadminGuard implements CanActivate {
  constructor(private readonly admin: AdminService) {}

  async canActivate(contexto: ExecutionContext): Promise<boolean> {
    const pedido = contexto.switchToHttp().getRequest<PedidoConSesion>();
    const sesion = pedido.sesion;

    if (!sesion) {
      throw new UnauthorizedException('Falta la sesión');
    }

    if (sesion.equipoInvitadoId || sesion.invitadoId) {
      throw new NotFoundException();
    }

    const permitido = await this.admin.esSuperadmin(sesion.usuarioId);
    if (!permitido) {
      throw new NotFoundException();
    }

    if (!sesion.conPasskey) {
      throw new ForbiddenException('Para administrar Yako debes entrar con tu huella o rostro');
    }

    return true;
  }
}
