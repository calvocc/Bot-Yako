import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { ComunidadFotosService, type VisorDeNino } from '../comunidad/comunidad-fotos.service';
import { AccesosJugadorService, type JugadorActivo } from './accesos-jugador.service';
import { DenunciarFotoDto } from './comunidad-fotos.dto';
import { EnlaceJugadorDto, ReaccionDto, TemporadaQuery } from './dto';
import { enviarFoto } from './fotos.controller';
import { Jugador, JugadorGuard } from './jugador.guard';
import { JugadorService } from './jugador.service';

const visor = ({ personaId }: JugadorActivo): VisorDeNino => ({ cara: 'jugador', personaId });

/** La puerta de la vista del jugador: sin guard, porque aún no hay sesión. */
@Controller('api/v1/auth/jugador')
export class JugadorAuthController {
  constructor(private readonly accesos: AccesosJugadorService) {}

  /** De quién es el enlace, sin gastarlo. `POST` para que el token no quede en registros de URLs. */
  @Post('vista')
  @HttpCode(HttpStatus.OK)
  vista(@Body() cuerpo: EnlaceJugadorDto) {
    return this.accesos.vistaPrevia(cuerpo.token);
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  canjear(@Body() cuerpo: EnlaceJugadorDto, @Headers('user-agent') userAgent: string | undefined) {
    return this.accesos.canjear(cuerpo.token, userAgent);
  }
}

/**
 * La vista del jugador (`/api/v1/jugador/*`): el niño ve solo lo suyo y no
 * escribe nada; el muro del equipo va aparte, en `MuroJugadorController`. Ninguna ruta recibe a quién mirar: sale de su sesión.
 */
@Controller('api/v1/jugador')
@UseGuards(JugadorGuard)
export class JugadorController {
  constructor(
    private readonly jugador: JugadorService,
    private readonly accesos: AccesosJugadorService,
    private readonly comunidadFotos: ComunidadFotosService,
  ) {}

  @Get('yo')
  yo(@Jugador() jugador: JugadorActivo) {
    return this.jugador.yo(jugador);
  }

  @Get('inicio')
  inicio(@Jugador() jugador: JugadorActivo) {
    return this.jugador.inicio(jugador.personaId);
  }

  @Get('partidos')
  partidos(@Jugador() jugador: JugadorActivo, @Query() query: TemporadaQuery) {
    return this.jugador.partidos(jugador.personaId, query.temporada);
  }

  @Get('partidos/:partidoId')
  async partido(
    @Jugador() jugador: JugadorActivo,
    @Param('partidoId', new ParseUUIDPipe()) partidoId: string,
  ) {
    return { ficha: await this.jugador.partido(jugador.personaId, partidoId) };
  }

  @Get('entrenos')
  entrenos(@Jugador() jugador: JugadorActivo) {
    return this.jugador.entrenos(jugador.personaId);
  }

  @Get('insignias')
  insignias(@Jugador() jugador: JugadorActivo) {
    return this.jugador.insignias(jugador.personaId);
  }

  @Get('foto')
  async foto(@Jugador() jugador: JugadorActivo, @Res() respuesta: Response): Promise<void> {
    enviarFoto(respuesta, await this.jugador.foto(jugador.personaId));
  }

  /** Fotos visibles de un partido del equipo del niño (Comunidad — Entrega 2). */
  @Get('partidos/:partidoId/fotos')
  fotosPartido(
    @Jugador() jugador: JugadorActivo,
    @Param('partidoId', new ParseUUIDPipe()) partidoId: string,
  ) {
    return this.comunidadFotos.listarFotosDePartidoDeNino(visor(jugador), partidoId);
  }

  /** Entrega autenticada de una foto de Comunidad del equipo del niño. */
  @Get('fotos/:fotoId')
  async fotoComunidad(
    @Jugador() jugador: JugadorActivo,
    @Param('fotoId', new ParseUUIDPipe()) fotoId: string,
    @Res() respuesta: Response,
  ): Promise<void> {
    enviarFoto(
      respuesta,
      await this.comunidadFotos.obtenerBinarioFotoDeNino(jugador.personaId, fotoId),
    );
  }

  /** Reacciona o quita la reacción del niño sobre una foto visible de su equipo. */
  @Put('fotos/:fotoId/reaccion')
  reaccionarFoto(
    @Jugador() jugador: JugadorActivo,
    @Param('fotoId', new ParseUUIDPipe()) fotoId: string,
    @Body() cuerpo: ReaccionDto,
  ) {
    return this.comunidadFotos.reaccionarFotoDeNino(visor(jugador), fotoId, cuerpo.tipo);
  }

  /** Permite al niño denunciar una foto de su equipo; se oculta de inmediato. */
  @Post('fotos/:fotoId/denunciar')
  @HttpCode(HttpStatus.CREATED)
  denunciarFoto(
    @Jugador() jugador: JugadorActivo,
    @Param('fotoId', new ParseUUIDPipe()) fotoId: string,
    @Body() cuerpo: DenunciarFotoDto,
  ) {
    return this.comunidadFotos.denunciarFotoDeNino(visor(jugador), fotoId, {
      motivo: cuerpo.motivo,
      detalle: cuerpo.detalle,
    });
  }

  @Post('salir')
  @HttpCode(HttpStatus.NO_CONTENT)
  async salir(@Jugador() jugador: JugadorActivo): Promise<void> {
    await this.accesos.salir(jugador.accesoId);
  }
}
