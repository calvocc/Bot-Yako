import {
  BadGatewayException,
  Body,
  Controller,
  ForbiddenException,
  HttpCode,
  HttpException,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { AgenteAcademiaService } from '../ia/agente-academia.service';
import { AccesoService } from './acceso.service';
import { AutenticadoGuard, Sesion } from './autenticado.guard';
import { CalificarIaAcademiaDto, PreguntarIaAcademiaDto } from './dto';
import type { SesionActiva } from './sesiones.service';

const uuid = new ParseUUIDPipe();

function adminStaff(sesion: SesionActiva): string {
  if (sesion.cara !== 'academia' || sesion.equipoInvitadoId) {
    throw new ForbiddenException('Entra con una cuenta de academia');
  }

  return sesion.usuarioId;
}

/**
 * Asistente de IA a nivel academia (`/api/v1/academias/:academiaId/ia/*`).
 * Solo lectura y exclusivo para administradores: funciona incluso cuando la
 * academia está en `solo_lectura`.
 */
@Controller('api/v1/academias/:academiaId/ia')
@UseGuards(AutenticadoGuard)
export class IaAcademiaController {
  constructor(
    private readonly acceso: AccesoService,
    private readonly agente: AgenteAcademiaService,
  ) {}

  @Post('preguntar')
  @HttpCode(HttpStatus.OK)
  async preguntar(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Body() cuerpo: PreguntarIaAcademiaDto,
  ) {
    const usuarioId = adminStaff(sesion);
    await this.acceso.exigirPermiso(usuarioId, academiaId, 'ia_academia');

    if (!this.agente.activo) {
      throw new ServiceUnavailableException('El asistente de IA no está habilitado');
    }

    const resultado = await this.agente.preguntar({
      academiaId,
      pregunta: cuerpo.pregunta,
      usuarioId,
      temporada: cuerpo.temporada,
      anteriores: cuerpo.anteriores,
    });

    if (resultado.tipo === 'cuota') {
      if (resultado.limite === 0) {
        throw new ForbiddenException({
          message:
            'Tu torneo finalizó y la IA no está disponible en solo lectura. Activa Yako para seguir consultándola.',
          codigo: resultado.motivoInvitada ?? 'invitada_cierre',
          etapa: resultado.etapaInvitada ?? 'cierre',
        });
      }
      const mensaje =
        resultado.motivoInvitada === 'plan_invitado'
          ? `La academia alcanzó el tope de ${resultado.limite} preguntas a la IA esta semana (plan invitado). Activa Yako para ampliar el límite.`
          : `La academia alcanzó el tope de ${resultado.limite} preguntas a la IA`;
      throw new HttpException(mensaje, HttpStatus.TOO_MANY_REQUESTS);
    }

    if (resultado.tipo === 'error') {
      throw new BadGatewayException('No se pudo obtener respuesta de la IA en este momento');
    }

    return {
      consultaId: resultado.consultaId,
      respuesta: resultado.texto,
      preguntaAnonima: resultado.preguntaAnonima ?? '',
      respuestaAnonima: resultado.respuestaAnonima ?? '',
    };
  }

  @Post('consultas/:consultaId/calificar')
  @HttpCode(HttpStatus.NO_CONTENT)
  async calificar(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('consultaId', uuid) consultaId: string,
    @Body() cuerpo: CalificarIaAcademiaDto,
  ): Promise<void> {
    await this.acceso.exigirPermiso(adminStaff(sesion), academiaId, 'ia_academia');

    const ok = await this.agente.calificar(consultaId, academiaId, cuerpo.calificacion);
    if (!ok) throw new NotFoundException('Consulta no encontrada');
  }
}
