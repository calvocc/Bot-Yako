import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { MAX_BYTES_FOTO, sanitizarImagenSinMetadatos } from '../almacenamiento';
import { PaquetesAnunciosService } from '../facturacion/paquetes-anuncios.service';
import { exigirDestino, staff } from './academia.controller';
import { type AccesoAcademia, AccesoService } from './acceso.service';
import { AnunciosService } from './anuncios.service';
import { AutenticadoGuard, Sesion } from './autenticado.guard';
import { leerCuerpoImagen } from './comunidad-fotos.controller';
import { CrearAnuncioDto, DestinoComunicadoDto, PedirPaqueteDto } from './dto';
import { enviarFoto } from './fotos.controller';
import type { SesionActiva } from './sesiones.service';

const uuid = new ParseUUIDPipe();
const suyos = (a: AccesoAcademia) => (a.todosLosEquipos ? null : a.equipoIds);

/** La publicidad de la academia por WhatsApp y los paquetes que compra. */
@Controller('api/v1/academias/:academiaId/anuncios')
@UseGuards(AutenticadoGuard)
export class AnunciosController {
  constructor(
    private readonly acceso: AccesoService,
    private readonly anuncios: AnunciosService,
    private readonly paquetes: PaquetesAnunciosService,
  ) {}

  @Get()
  async resumen(@Sesion() sesion: SesionActiva, @Param('academiaId', uuid) academiaId: string) {
    return this.anuncios.resumen(academiaId, suyos(await this.exigir(sesion, academiaId)));
  }

  @Get('alcance')
  async alcance(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Query() destino: DestinoComunicadoDto,
  ) {
    exigirDestino(await this.exigir(sesion, academiaId), destino);

    return this.anuncios.alcance(academiaId, destino);
  }

  @Post()
  async crear(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Body() cuerpo: CrearAnuncioDto,
  ) {
    exigirDestino(await this.exigir(sesion, academiaId, true), cuerpo);

    return this.anuncios.crear(academiaId, cuerpo, staff(sesion));
  }

  /** El cuerpo es la imagen: JPG o PNG de hasta 5 MB. */
  @Post('imagenes')
  async subirImagen(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Req() req: Request,
  ) {
    await this.exigir(sesion, academiaId, true);
    const contenido = await leerCuerpoImagen(req, MAX_BYTES_FOTO);

    return this.anuncios.subirImagen(academiaId, staff(sesion), contenido);
  }

  @Get('imagenes/:imagenId')
  async imagen(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('imagenId', uuid) imagenId: string,
    @Res() respuesta: Response,
  ): Promise<void> {
    const acceso = await this.exigir(sesion, academiaId);
    enviarFoto(
      respuesta,
      await this.anuncios.imagenDeAcademia(academiaId, imagenId, staff(sesion), suyos(acceso)),
    );
  }

  @Post('paquetes')
  async pedirPaquete(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Body() { mensajes }: PedirPaqueteDto,
  ) {
    await this.exigir(sesion, academiaId, true);

    return this.paquetes.pedir(academiaId, staff(sesion), mensajes);
  }

  @Post('paquetes/:paqueteId/comprobante')
  @HttpCode(HttpStatus.OK)
  async comprobante(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('paqueteId', uuid) paqueteId: string,
    @Req() req: Request,
  ) {
    await this.exigir(sesion, academiaId, true);
    const imagen = sanitizarImagenSinMetadatos(await leerCuerpoImagen(req, MAX_BYTES_FOTO));
    if (!imagen.ok) throw new BadRequestException(imagen.motivo);

    return this.paquetes.enviarComprobante(academiaId, paqueteId, {
      nombre: `comprobante.${imagen.formato.extension}`,
      contenido: imagen.buffer,
    });
  }

  @Delete('paquetes/:paqueteId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async cancelarPaquete(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('paqueteId', uuid) paqueteId: string,
  ): Promise<void> {
    await this.exigir(sesion, academiaId, true);
    await this.paquetes.cancelar(academiaId, paqueteId);
  }

  private exigir(
    sesion: SesionActiva,
    academiaId: string,
    escritura = false,
  ): Promise<AccesoAcademia> {
    return this.acceso.exigirPermiso(staff(sesion), academiaId, 'anuncios_enviar', { escritura });
  }
}
