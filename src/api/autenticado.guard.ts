import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { HEADER_PANEL, leerToken } from './sesion';
import { type SesionActiva, SesionesService } from './sesiones.service';

interface PedidoConSesion extends Request {
  sesion?: SesionActiva;
}

const METODOS_DE_LECTURA = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Toda ruta de `/api/v1` (salvo el ingreso) pasa por acá: sin sesión vigente
 * responde 401. Con cookie, un pedido que escribe debe traer además el
 * encabezado `x-yako-panel` (defensa contra CSRF).
 */
@Injectable()
export class AutenticadoGuard implements CanActivate {
  constructor(private readonly sesiones: SesionesService) {}

  async canActivate(contexto: ExecutionContext): Promise<boolean> {
    const pedido = contexto.switchToHttp().getRequest<PedidoConSesion>();
    const leido = leerToken(pedido.headers.authorization, pedido.headers.cookie);

    if (!leido) throw new UnauthorizedException('Falta la sesión');

    if (
      leido.origen === 'cookie' &&
      !METODOS_DE_LECTURA.has(pedido.method) &&
      pedido.headers[HEADER_PANEL] !== '1'
    ) {
      throw new ForbiddenException('Falta el encabezado del panel');
    }

    const sesion = await this.sesiones.validar(leido.token);

    if (!sesion) throw new UnauthorizedException('La sesión venció o no existe');

    pedido.sesion = sesion;
    return true;
  }
}

/** La sesión del pedido, ya validada por `AutenticadoGuard`. */
export const Sesion = createParamDecorator((_dato: unknown, contexto: ExecutionContext) => {
  const sesion = contexto.switchToHttp().getRequest<PedidoConSesion>().sesion;

  if (!sesion) throw new UnauthorizedException('Falta la sesión');

  return sesion;
});
