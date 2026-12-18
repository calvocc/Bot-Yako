import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { eq, inArray } from 'drizzle-orm';
import { TypedConfigService } from '../config/config.service';
import { DbService } from '../db/db.service';
import { cuentasAcademia, invitadosAcceso, usuarios } from '../db/schema';
import { AuthService } from '../auth/auth.service';
import { AliadosService } from '../torneos/aliados.service';
import { AccesoService } from './acceso.service';
import { AutenticadoGuard, Sesion } from './autenticado.guard';
import { cookieBorrada } from './sesion';
import { type SesionActiva, SesionesService } from './sesiones.service';

/** Quién soy y salir. */
@Controller('api/v1')
@UseGuards(AutenticadoGuard)
export class YoController {
  constructor(
    private readonly db: DbService,
    private readonly acceso: AccesoService,
    private readonly auth: AuthService,
    private readonly sesiones: SesionesService,
    private readonly config: TypedConfigService,
    private readonly aliados: AliadosService,
  ) {}

  @Get('yo')
  async yo(@Sesion() sesion: SesionActiva) {
    if (sesion.invitadoId && sesion.equipoInvitadoId) {
      const [invitado] = await this.db.db
        .select({ id: invitadosAcceso.id, nombre: invitadosAcceso.nombre })
        .from(invitadosAcceso)
        .where(eq(invitadosAcceso.id, sesion.invitadoId))
        .limit(1);

      if (!invitado) throw new UnauthorizedException('El acceso de invitado ya no existe');

      return {
        usuario: invitado,
        cara: sesion.cara,
        carasDisponibles: [],
        venceEn: sesion.venceEn.toISOString(),
        equipoInvitadoId: sesion.equipoInvitadoId,
        academias: [],
        organizadores: [],
      };
    }

    const [usuario] = await this.db.db
      .select({ id: usuarios.id, nombre: usuarios.nombre })
      .from(usuarios)
      .where(eq(usuarios.id, sesion.usuarioId))
      .limit(1);

    if (!usuario) throw new UnauthorizedException('El usuario de la sesión ya no existe');

    // Una sesión de familia no lista las academias ni organizadores de staff.
    const [academias, carasDisponibles, organizadoresLista] = await Promise.all([
      sesion.cara === 'academia' ? this.acceso.academiasDe(sesion.usuarioId) : Promise.resolve([]),
      this.auth.carasDisponiblesDe(sesion.usuarioId),
      sesion.cara === 'academia'
        ? this.aliados.listarOrganizadoresDe(sesion.usuarioId)
        : Promise.resolve([]),
    ]);

    const academiaIds = academias.map((a) => a.academiaId);
    const cuentas = academiaIds.length
      ? await this.db.db
          .select({
            academiaId: cuentasAcademia.academiaId,
            estado: cuentasAcademia.estado,
          })
          .from(cuentasAcademia)
          .where(inArray(cuentasAcademia.academiaId, academiaIds))
      : [];
    const estadoPorAcademia = new Map(cuentas.map((c) => [c.academiaId, c.estado]));

    return {
      usuario,
      cara: sesion.cara,
      carasDisponibles,
      venceEn: sesion.venceEn.toISOString(),
      academias: academias.map(
        ({ academiaId, academiaNombre, rol, permisos, todosLosEquipos, cargo }) => ({
          id: academiaId,
          nombre: academiaNombre,
          rol,
          permisos,
          todosLosEquipos,
          cargo,
          estadoCuenta: estadoPorAcademia.get(academiaId) ?? null,
        }),
      ),
      organizadores: organizadoresLista,
    };
  }

  @Post('auth/salir')
  @HttpCode(HttpStatus.NO_CONTENT)
  async salir(
    @Sesion() sesion: SesionActiva,
    @Res({ passthrough: true }) respuesta: Response,
  ): Promise<void> {
    await this.sesiones.revocar(sesion.id);
    respuesta.setHeader('Set-Cookie', cookieBorrada(this.config.esProduccion));
  }
}
