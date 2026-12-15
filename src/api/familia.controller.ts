import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { ComprobantesService } from '../cobros/comprobantes.service';
import { nombreDeArchivo } from '../pdf/documento';
import { renderizarPdf } from '../pdf/render';
import { AutenticadoGuard, Sesion } from './autenticado.guard';
import { ComunicadosService } from './comunicados.service';
import { ActualizarFotoDto, TemporadaQuery } from './dto';
import { FamiliaService } from './familia.service';
import type { SesionActiva } from './sesiones.service';

const uuid = new ParseUUIDPipe();

function padre(sesion: SesionActiva): string {
  if (sesion.cara !== 'familia') throw new ForbiddenException('Entra con la cara de familia');

  return sesion.usuarioId;
}

/**
 * Panel para padres (`/api/v1/familia/*`): hijos vinculados, ficha deportiva,
 * foto autorizada, pagos, comprobantes, paz y salvo y comunicados.
 */
@Controller('api/v1/familia')
@UseGuards(AutenticadoGuard)
export class FamiliaController {
  constructor(
    private readonly familia: FamiliaService,
    private readonly comunicados: ComunicadosService,
    private readonly comprobantes: ComprobantesService,
  ) {}

  @Get('hijos')
  async hijos(@Sesion() sesion: SesionActiva) {
    return { hijos: await this.familia.hijos(padre(sesion)) };
  }

  @Get('hijos/:personaId')
  async fichaHijo(
    @Sesion() sesion: SesionActiva,
    @Param('personaId', uuid) personaId: string,
    @Query() query: TemporadaQuery,
  ) {
    return { hijo: await this.familia.fichaHijo(padre(sesion), personaId, query.temporada) };
  }

  @Put('hijos/:personaId/foto')
  async actualizarFoto(
    @Sesion() sesion: SesionActiva,
    @Param('personaId', uuid) personaId: string,
    @Body() cuerpo: ActualizarFotoDto,
  ) {
    return this.familia.actualizarFoto(padre(sesion), personaId, cuerpo.fotoUrl, cuerpo.autorizado);
  }

  @Get('pagos')
  async pagos(@Sesion() sesion: SesionActiva) {
    return { hijos: await this.familia.pagos(padre(sesion)) };
  }

  @Get('pagos/:pagoId/comprobante')
  async comprobante(
    @Sesion() sesion: SesionActiva,
    @Param('pagoId', uuid) pagoId: string,
    @Res() respuesta: Response,
  ): Promise<void> {
    const doc = await this.comprobantes.documentoComprobante(pagoId, padre(sesion), {
      soloTutor: true,
    });
    if (!doc) throw new NotFoundException('Comprobante no encontrado');

    const pdf = await renderizarPdf(doc);
    respuesta.setHeader('Content-Type', 'application/pdf');
    respuesta.setHeader('Content-Disposition', `inline; filename="${nombreDeArchivo(doc)}"`);
    respuesta.send(pdf);
  }

  @Get('hijos/:personaId/paz-y-salvo')
  async pazYSalvo(
    @Sesion() sesion: SesionActiva,
    @Param('personaId', uuid) personaId: string,
    @Res() respuesta: Response,
  ): Promise<void> {
    const res = await this.comprobantes.documentoPazYSalvo(personaId, padre(sesion), undefined, {
      soloTutor: true,
    });
    if (res.tipo === 'no_disponible') throw new NotFoundException('Hijo no encontrado');
    if (res.tipo === 'con_vencido') {
      throw new ConflictException(
        `${res.nombre} tiene saldo vencido (${res.vencido}); no se puede emitir paz y salvo`,
      );
    }

    const pdf = await renderizarPdf(res.documento);
    respuesta.setHeader('Content-Type', 'application/pdf');
    respuesta.setHeader(
      'Content-Disposition',
      `inline; filename="${nombreDeArchivo(res.documento)}"`,
    );
    respuesta.send(pdf);
  }

  @Get('comunicados')
  async comunicadosFamilia(@Sesion() sesion: SesionActiva) {
    return { comunicados: await this.comunicados.listarParaFamilia(padre(sesion)) };
  }
}
