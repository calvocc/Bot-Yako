import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { PrivacidadService } from '../privacidad/privacidad.service';
import { AccesoService } from './acceso.service';
import { AutenticadoGuard, Sesion } from './autenticado.guard';
import {
  AceptarTerminosDto,
  CrearSolicitudPrivacidadDto,
  ResolverSolicitudPrivacidadDto,
} from './privacidad.dto';
import type { SesionActiva } from './sesiones.service';

const uuid = new ParseUUIDPipe();

function padre(sesion: SesionActiva): string {
  if (sesion.cara !== 'familia') throw new ForbiddenException('Entra con la cara de familia');
  return sesion.usuarioId;
}

function staff(sesion: SesionActiva): string {
  if (sesion.cara !== 'academia' || sesion.equipoInvitadoId) {
    throw new ForbiddenException('Entra con la cara de academia');
  }
  return sesion.usuarioId;
}

/**
 * Endpoints de Privacidad y Ley 1581 de 2012 (Habeas Data):
 * - Familia: exportar datos propios y de hijos vinculados, listar y radicar solicitudes.
 * - Academia (director / `personal_gestionar`): listar y resolver solicitudes (incl. anonimización segura).
 */
@Controller('api/v1')
@UseGuards(AutenticadoGuard)
export class PrivacidadController {
  constructor(
    private readonly acceso: AccesoService,
    private readonly privacidad: PrivacidadService,
  ) {}

  @Get('familia/datos/exportar')
  async exportarDatosFamilia(@Sesion() sesion: SesionActiva) {
    return this.privacidad.exportarDatosFamilia(padre(sesion));
  }

  @Get('familia/privacidad/solicitudes')
  async listarSolicitudesFamilia(@Sesion() sesion: SesionActiva) {
    const solicitudes = await this.privacidad.listarSolicitudesUsuario(padre(sesion));
    return { solicitudes };
  }

  @Post('familia/privacidad/solicitudes')
  async crearSolicitudFamilia(
    @Sesion() sesion: SesionActiva,
    @Body() cuerpo: CrearSolicitudPrivacidadDto,
  ) {
    const solicitud = await this.privacidad.crearSolicitudUsuario({
      usuarioId: padre(sesion),
      personaId: cuerpo.personaId,
      academiaId: cuerpo.academiaId,
      tipo: cuerpo.tipo,
      motivo: cuerpo.motivo,
    });
    return { solicitud };
  }

  /** Los acepta quien dirige la academia; también si está en solo lectura. */
  @Post('academias/:academiaId/terminos')
  @HttpCode(HttpStatus.NO_CONTENT)
  async aceptarTerminos(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Body() { version }: AceptarTerminosDto,
  ): Promise<void> {
    const usuarioId = staff(sesion);
    await this.acceso.exigirAcademia(usuarioId, academiaId, 'admin');
    await this.privacidad.aceptarTerminos(academiaId, usuarioId, version);
  }

  @Get('academias/:academiaId/privacidad/solicitudes')
  async listarSolicitudesAcademia(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
  ) {
    await this.acceso.exigirPermiso(staff(sesion), academiaId, 'personal_gestionar');
    return this.privacidad.listarSolicitudesAcademia(academiaId);
  }

  @Patch('academias/:academiaId/privacidad/solicitudes/:solicitudId')
  async resolverSolicitudAcademia(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('solicitudId', uuid) solicitudId: string,
    @Body() cuerpo: ResolverSolicitudPrivacidadDto,
  ) {
    const actorId = staff(sesion);
    // Ley 1581: resolver reclamos legales funciona incluso si la academia está en `solo_lectura`.
    await this.acceso.exigirPermiso(actorId, academiaId, 'personal_gestionar');
    const solicitud = await this.privacidad.resolverSolicitudAcademia({
      academiaId,
      solicitudId,
      actorId,
      estado: cuerpo.estado,
      respuesta: cuerpo.respuesta,
      anonimizarMenor: cuerpo.anonimizarMenor,
    });
    return { solicitud };
  }
}
