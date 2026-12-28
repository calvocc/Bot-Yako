import { timingSafeEqual } from 'node:crypto';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Logger,
  NotFoundException,
  Optional,
  Param,
  ParseUUIDPipe,
  Patch,
  PayloadTooLargeException,
  Post,
  Put,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { MAX_BYTES_FOTO } from '../almacenamiento';
import { ComunidadFotosService } from '../comunidad/comunidad-fotos.service';
import { TypedConfigService } from '../config/config.service';
import { AccesoService } from './acceso.service';
import { AutenticadoGuard, Sesion } from './autenticado.guard';
import {
  DenunciarFotoDto,
  DescartarCasoGraveDto,
  ListarDenunciasQueryDto,
  ResolverDenunciaFotoDto,
} from './comunidad-fotos.dto';
import { ReaccionDto } from './dto';
import { enviarFoto } from './fotos.controller';
import type { SesionActiva } from './sesiones.service';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type RequestConRawBody = Request & { rawBody?: Buffer };

export async function leerCuerpoImagen(req: RequestConRawBody, maxBytes: number): Promise<Buffer> {
  const contentLength = Number(req.headers['content-length']);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new PayloadTooLargeException('La foto supera el límite permitido de 5 MB');
  }

  if (Buffer.isBuffer(req.body)) {
    if (req.body.length > maxBytes) {
      throw new PayloadTooLargeException('La foto supera el límite permitido de 5 MB');
    }
    return req.body;
  }

  if (req.readableEnded) {
    if (Buffer.isBuffer(req.rawBody)) {
      if (req.rawBody.length > maxBytes) {
        throw new PayloadTooLargeException('La foto supera el límite permitido de 5 MB');
      }
      return req.rawBody;
    }
    return Buffer.alloc(0);
  }

  const partes: Buffer[] = [];
  let total = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += buf.length;
    if (total > maxBytes) {
      throw new PayloadTooLargeException('La foto supera el límite permitido de 5 MB');
    }
    partes.push(buf);
  }

  return Buffer.concat(partes, total);
}

function parsearListaUuids(valor: string | undefined, nombreCampo: string): string[] {
  if (!valor || !valor.trim()) return [];
  const partes = valor
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  for (const p of partes) {
    if (!UUID_REGEX.test(p)) {
      throw new BadRequestException(`${nombreCampo} contiene un UUID inválido`);
    }
  }
  return partes;
}

function parsearUuidOpcional(valor: string | undefined, nombreCampo: string): string | null {
  if (!valor || !valor.trim()) return null;
  const limpio = valor.trim();
  if (!UUID_REGEX.test(limpio)) {
    throw new BadRequestException(`${nombreCampo} debe ser un UUID válido`);
  }
  return limpio;
}

/**
 * Fotos ligadas a un partido (`/api/v1/partidos/:partidoId/fotos`).
 * Toda foto de Comunidad pertenece a un partido en curso o finalizado.
 */
@Controller('api/v1/partidos')
@UseGuards(AutenticadoGuard)
export class ComunidadPartidosFotosController {
  constructor(
    private readonly fotos: ComunidadFotosService,
    private readonly acceso: AccesoService,
  ) {}

  @Get(':partidoId/fotos')
  listar(
    @Sesion() sesion: SesionActiva,
    @Param('partidoId', new ParseUUIDPipe()) partidoId: string,
  ) {
    return this.fotos.listarFotosDePartidoParaAdulto(sesion, partidoId, this.acceso);
  }

  @Post(':partidoId/fotos')
  async subir(
    @Sesion() sesion: SesionActiva,
    @Param('partidoId', new ParseUUIDPipe()) partidoId: string,
    @Query('personasIds') personasIdsQuery: string | undefined,
    @Headers('x-foto-personas') personasIdsHeader: string | undefined,
    @Query('jugadorId') jugadorIdQuery: string | undefined,
    @Headers('x-foto-jugador-id') jugadorIdHeader: string | undefined,
    @Query('sinNinos') sinNinosQuery: string | undefined,
    @Headers('x-foto-sin-ninos') sinNinosHeader: string | undefined,
    @Req() req: RequestConRawBody,
  ) {
    const personasIds = parsearListaUuids(personasIdsQuery ?? personasIdsHeader, 'personasIds');
    const jugadorId = parsearUuidOpcional(jugadorIdQuery ?? jugadorIdHeader, 'jugadorId');
    const sinNinosRaw = sinNinosQuery ?? sinNinosHeader;
    const sinNinos = sinNinosRaw === 'true' || sinNinosRaw === '1';
    const buffer = await leerCuerpoImagen(req, MAX_BYTES_FOTO);

    const foto = await this.fotos.subirFotoDePartido(
      sesion,
      partidoId,
      { buffer, personasIds, jugadorId, sinNinos },
      this.acceso,
    );
    return { foto };
  }
}

/**
 * Lectura autenticada de fotos de Comunidad y radicación de denuncias
 * (`/api/v1/comunidad/fotos/*`).
 */
@Controller('api/v1/comunidad/fotos')
@UseGuards(AutenticadoGuard)
export class ComunidadFotosController {
  constructor(
    private readonly fotos: ComunidadFotosService,
    private readonly acceso: AccesoService,
  ) {}

  @Get(':fotoId')
  async obtenerBinario(
    @Sesion() sesion: SesionActiva,
    @Param('fotoId', new ParseUUIDPipe()) fotoId: string,
    @Res() respuesta: Response,
  ): Promise<void> {
    const objeto = await this.fotos.obtenerBinarioFotoParaAdulto(sesion, fotoId, this.acceso);
    enviarFoto(respuesta, objeto);
  }

  @Put(':fotoId/reaccion')
  reaccionar(
    @Sesion() sesion: SesionActiva,
    @Param('fotoId', new ParseUUIDPipe()) fotoId: string,
    @Body() cuerpo: ReaccionDto,
  ) {
    return this.fotos.reaccionarFotoAdulto(sesion, fotoId, cuerpo.tipo, this.acceso);
  }

  @Post(':fotoId/denunciar')
  @HttpCode(HttpStatus.CREATED)
  denunciar(
    @Sesion() sesion: SesionActiva,
    @Param('fotoId', new ParseUUIDPipe()) fotoId: string,
    @Body() cuerpo: DenunciarFotoDto,
  ) {
    return this.fotos.denunciarFotoAdulto(
      sesion,
      fotoId,
      { motivo: cuerpo.motivo, detalle: cuerpo.detalle },
      this.acceso,
    );
  }
}

/**
 * Bandeja de denuncias de fotos de la academia
 * (`/api/v1/academias/:academiaId/comunidad/denuncias/*`).
 * Solo accesible para personal de la academia con permiso `ninos_editar`.
 */
@Controller('api/v1/academias/:academiaId/comunidad/denuncias')
@UseGuards(AutenticadoGuard)
export class ComunidadDenunciasController {
  constructor(
    private readonly fotos: ComunidadFotosService,
    private readonly acceso: AccesoService,
  ) {}

  @Get()
  listar(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', new ParseUUIDPipe()) academiaId: string,
    @Query() query: ListarDenunciasQueryDto,
  ) {
    return this.fotos.listarDenunciasAcademia(sesion, academiaId, this.acceso, query.estado);
  }

  @Get(':denunciaId/foto')
  async obtenerFotoEvidencia(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', new ParseUUIDPipe()) academiaId: string,
    @Param('denunciaId', new ParseUUIDPipe()) denunciaId: string,
    @Res() respuesta: Response,
  ): Promise<void> {
    const objeto = await this.fotos.obtenerBinarioFotoDenuncia(
      sesion,
      academiaId,
      denunciaId,
      this.acceso,
    );
    enviarFoto(respuesta, objeto);
  }

  @Patch(':denunciaId')
  resolver(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', new ParseUUIDPipe()) academiaId: string,
    @Param('denunciaId', new ParseUUIDPipe()) denunciaId: string,
    @Body() cuerpo: ResolverDenunciaFotoDto,
  ) {
    return this.fotos.resolverDenunciaAcademia(
      sesion,
      academiaId,
      denunciaId,
      { accion: cuerpo.accion, nota: cuerpo.nota },
      this.acceso,
    );
  }
}

const HEADER_SECRETO_YAKO = 'x-yako-admin-secreto';

/**
 * Acciones exclusivas del equipo interno de Yako sobre casos graves de Comunidad
 * (`/api/v1/yako/comunidad/*`).
 *
 * Protegido con `YAKO_ADMIN_SECRETO` en tiempo constante (como `/tareas/diarias`):
 * sin el secreto configurado devuelve 404; con secreto inválido, 401.
 * Ningún administrador de academia puede descartar un caso grave ni levantar bloqueos.
 */
@Controller('api/v1/yako/comunidad')
export class ComunidadYakoController {
  private readonly logger = new Logger(ComunidadYakoController.name);
  private readonly secreto: Buffer | null;

  constructor(
    private readonly fotos: ComunidadFotosService,
    @Optional() config?: TypedConfigService,
  ) {
    const valor = config?.get('YAKO_ADMIN_SECRETO');
    this.secreto = valor ? Buffer.from(valor, 'utf8') : null;
  }

  private verificarSecretoYako(recibido?: string): void {
    if (!this.secreto) throw new NotFoundException();
    if (!recibido) throw new UnauthorizedException();

    const buffer = Buffer.from(recibido, 'utf8');
    if (buffer.length !== this.secreto.length || !timingSafeEqual(buffer, this.secreto)) {
      this.logger.warn('Se rechazó una llamada interna de Yako con secreto inválido');
      throw new UnauthorizedException();
    }
  }

  /** Lista denuncias de caso grave y bloqueos activos (incluyendo `bloqueoId`). */
  @Get('casos-graves')
  listarCasosGraves(@Headers(HEADER_SECRETO_YAKO) secreto?: string) {
    this.verificarSecretoYako(secreto);
    return this.fotos.listarCasosGravesParaYako();
  }

  /** Descarta un reporte `caso_grave` erróneo y restaura la foto si no hay otras pendientes. */
  @Post('denuncias/:denunciaId/descartar-grave')
  @HttpCode(HttpStatus.OK)
  descartarCasoGrave(
    @Headers(HEADER_SECRETO_YAKO) secreto: string | undefined,
    @Param('denunciaId', new ParseUUIDPipe()) denunciaId: string,
    @Body() cuerpo: DescartarCasoGraveDto,
  ) {
    this.verificarSecretoYako(secreto);
    return this.fotos.descartarCasoGravePorYako(denunciaId, cuerpo.nota);
  }

  /** Levanta un bloqueo grave tras revisión de Yako y restaura solo la ficha suspendida por él. */
  @Post('bloqueos/:bloqueoId/levantar')
  @HttpCode(HttpStatus.OK)
  levantarBloqueo(
    @Headers(HEADER_SECRETO_YAKO) secreto: string | undefined,
    @Param('bloqueoId', new ParseUUIDPipe()) bloqueoId: string,
  ) {
    this.verificarSecretoYako(secreto);
    return this.fotos.levantarBloqueoGravePorYako(bloqueoId);
  }
}
