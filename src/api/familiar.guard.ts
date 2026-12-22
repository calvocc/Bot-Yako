import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { type FamiliarActivo, FamiliaresInvitadosService } from './familiares-invitados.service';
import { leerToken } from './sesion';

interface PedidoConFamiliar extends Request {
  familiar?: FamiliarActivo;
}

/** `causa` le dice al panel qué pantalla mostrar; nunca lleva el motivo de la academia. */
const sinAcceso = (causa: 'retirado' | 'vencido') =>
  new UnauthorizedException({
    statusCode: HttpStatus.UNAUTHORIZED,
    message: causa === 'retirado' ? 'Ya no tienes acceso' : 'El acceso venció o ya no existe',
    causa,
  });

/**
 * Rutas `/familiar/*`: solo entra el token del familiar invitado, y solo por
 * `Authorization: Bearer`, como en `JugadorGuard`.
 */
@Injectable()
export class FamiliarGuard implements CanActivate {
  constructor(private readonly familiares: FamiliaresInvitadosService) {}

  async canActivate(contexto: ExecutionContext): Promise<boolean> {
    const pedido = contexto.switchToHttp().getRequest<PedidoConFamiliar>();
    const leido = leerToken(pedido.headers.authorization, undefined);
    if (!leido) throw sinAcceso('vencido');

    const familiar = await this.familiares.validar(leido.token);
    if (!familiar) throw sinAcceso(await this.familiares.porQueNoEntra(leido.token));

    pedido.familiar = familiar;
    return true;
  }
}

/** El familiar del pedido, ya validado por `FamiliarGuard`. */
export const Familiar = createParamDecorator((_dato: unknown, contexto: ExecutionContext) => {
  const familiar = contexto.switchToHttp().getRequest<PedidoConFamiliar>().familiar;

  if (!familiar) throw sinAcceso('vencido');

  return familiar;
});
