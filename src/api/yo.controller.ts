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
import {
  academias as tablaAcademias,
  cuentasAcademia,
  equipos,
  invitadosAcceso,
  usuarios,
} from '../db/schema';
import { AuthService } from '../auth/auth.service';
import { PrivacidadService } from '../privacidad/privacidad.service';
import { VERSION_TERMINOS_USO } from '../privacidad/reglas-privacidad';
import { AliadosService } from '../torneos/aliados.service';
import { AccesoService } from './acceso.service';
import { AdminService } from './admin.service';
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
    private readonly privacidad: PrivacidadService,
    private readonly admin: AdminService,
  ) {}

  @Get('yo')
  async yo(@Sesion() sesion: SesionActiva) {
    if (sesion.invitadoId && sesion.equipoInvitadoId) {
      const [invitado] = await this.db.db
        .select({
          id: invitadosAcceso.id,
          nombre: invitadosAcceso.nombre,
          equipoNombre: equipos.nombre,
          academiaNombre: tablaAcademias.nombre,
        })
        .from(invitadosAcceso)
        .innerJoin(equipos, eq(equipos.id, invitadosAcceso.equipoId))
        .innerJoin(tablaAcademias, eq(tablaAcademias.id, invitadosAcceso.academiaId))
        .where(eq(invitadosAcceso.id, sesion.invitadoId))
        .limit(1);

      if (!invitado) throw new UnauthorizedException('El acceso de invitado ya no existe');

      return {
        usuario: { id: invitado.id, nombre: invitado.nombre },
        cara: sesion.cara,
        carasDisponibles: [],
        venceEn: sesion.venceEn.toISOString(),
        equipoInvitadoId: sesion.equipoInvitadoId,
        invitado: {
          equipoNombre: invitado.equipoNombre,
          academiaNombre: invitado.academiaNombre,
          secciones: sesion.seccionesInvitado ?? [],
        },
        academias: [],
        organizadores: [],
      };
    }

    // Todo a la vez: el panel pide esto en cada pantalla.
    const [
      [usuario],
      { academias, cuentas, aceptaron },
      carasDisponibles,
      organizadoresLista,
      esSuperadmin,
    ] = await Promise.all([
      this.db.db
        .select({ id: usuarios.id, nombre: usuarios.nombre })
        .from(usuarios)
        .where(eq(usuarios.id, sesion.usuarioId))
        .limit(1),
      // Una sesión de familia no lista las academias ni organizadores de staff.
      sesion.cara === 'academia'
        ? this.academiasConCuenta(sesion.usuarioId)
        : { academias: [], cuentas: [], aceptaron: new Set<string>() },
      this.auth.carasDisponiblesDe(sesion.usuarioId),
      sesion.cara === 'academia' ? this.aliados.listarOrganizadoresDe(sesion.usuarioId) : [],
      this.admin.esSuperadmin(sesion.usuarioId),
    ]);

    if (!usuario) throw new UnauthorizedException('El usuario de la sesión ya no existe');

    const estadoPorAcademia = new Map(cuentas.map((c) => [c.academiaId, c.estado]));

    return {
      usuario,
      cara: sesion.cara,
      carasDisponibles,
      venceEn: sesion.venceEn.toISOString(),
      esSuperadmin,
      conPasskey: Boolean(sesion.conPasskey),
      academias: academias.map(
        ({ academiaId, academiaNombre, rol, permisos, todosLosEquipos, cargo }) => ({
          id: academiaId,
          nombre: academiaNombre,
          rol,
          permisos,
          todosLosEquipos,
          cargo,
          estadoCuenta: estadoPorAcademia.get(academiaId) ?? null,
          // Los acepta quien dirige; a los demás no se les pregunta.
          terminosPorAceptar:
            rol === 'admin' && !aceptaron.has(academiaId) ? VERSION_TERMINOS_USO : null,
        }),
      ),
      organizadores: organizadoresLista,
    };
  }

  private async academiasConCuenta(usuarioId: string) {
    const academias = await this.acceso.academiasDe(usuarioId);
    const ids = academias.map((a) => a.academiaId);
    const [cuentas, aceptaron] = await Promise.all([
      ids.length
        ? this.db.db
            .select({ academiaId: cuentasAcademia.academiaId, estado: cuentasAcademia.estado })
            .from(cuentasAcademia)
            .where(inArray(cuentasAcademia.academiaId, ids))
        : [],
      this.privacidad.conTerminos(ids),
    ]);

    return { academias, cuentas, aceptaron };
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
