import { Controller, Get, Param, ParseUUIDPipe, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { AutenticadoGuard, Sesion } from './autenticado.guard';
import { FamiliaService } from './familia.service';
import type { SesionActiva } from './sesiones.service';

/**
 * Entrega autenticada de fotos de menores almacenadas en R2 (bucket privado).
 * Valida la sesión y el permiso sobre la persona (familia, academia o invitado
 * del equipo) antes de devolver los bytes.
 */
@Controller('api/v1/personas')
@UseGuards(AutenticadoGuard)
export class FotosController {
  constructor(private readonly familia: FamiliaService) {}

  @Get(':personaId/foto')
  async obtenerFoto(
    @Sesion() sesion: SesionActiva,
    @Param('personaId', new ParseUUIDPipe()) personaId: string,
    @Res() respuesta: Response,
  ): Promise<void> {
    const objeto = await this.familia.obtenerFotoAutorizada(sesion, personaId);
    const contentType = /^image\/(jpeg|png|webp)$/i.test(objeto.contentType)
      ? objeto.contentType
      : 'application/octet-stream';
    respuesta.setHeader('Content-Type', contentType);
    respuesta.setHeader('Cache-Control', 'private, max-age=60');
    respuesta.setHeader('Vary', 'Authorization, Cookie');
    respuesta.setHeader('X-Content-Type-Options', 'nosniff');
    respuesta.send(objeto.buffer);
  }
}
