import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { AccesosJugadorService, type JugadorActivo } from './accesos-jugador.service';
import { leerToken } from './sesion';

interface PedidoConJugador extends Request {
  jugador?: JugadorActivo;
}

/**
 * Rutas `/jugador/*`: solo entra el token del niño, y solo por
 * `Authorization: Bearer`. La cookie de la API es de los adultos: aunque un
 * navegador la mande, acá no cuenta.
 */
@Injectable()
export class JugadorGuard implements CanActivate {
  constructor(private readonly accesos: AccesosJugadorService) {}

  async canActivate(contexto: ExecutionContext): Promise<boolean> {
    const pedido = contexto.switchToHttp().getRequest<PedidoConJugador>();
    const leido = leerToken(pedido.headers.authorization, undefined);
    const jugador = leido && (await this.accesos.validar(leido.token));

    if (!jugador) throw new UnauthorizedException('El acceso venció o ya no existe');

    pedido.jugador = jugador;
    return true;
  }
}

/** El niño del pedido, ya validado por `JugadorGuard`. */
export const Jugador = createParamDecorator((_dato: unknown, contexto: ExecutionContext) => {
  const jugador = contexto.switchToHttp().getRequest<PedidoConJugador>().jugador;

  if (!jugador) throw new UnauthorizedException('El acceso venció o ya no existe');

  return jugador;
});
