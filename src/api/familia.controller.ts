import {
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Optional,
  Param,
  ParseUUIDPipe,
  PayloadTooLargeException,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { MAX_BYTES_FOTO } from '../almacenamiento';
import { ComprobantesService } from '../cobros/comprobantes.service';
import { ComunidadFotosService } from '../comunidad/comunidad-fotos.service';
import { nombreDeArchivo } from '../pdf/documento';
import { renderizarPdf } from '../pdf/render';
import { AutorizacionesService } from '../retencion/autorizaciones.service';
import { EncuestasService } from '../retencion/encuestas.service';
import { AcademiaInvitadaService } from '../torneos/invitada.service';
import { TorneoPublicoService } from '../torneos/publico.service';
import { AccesosJugadorService } from './accesos-jugador.service';
import { AutenticadoGuard, Sesion } from './autenticado.guard';
import { AnunciosService } from './anuncios.service';
import { ComunicadosService } from './comunicados.service';
import {
  ActualizarAutorizacionFamiliaDto,
  ActualizarFotoDto,
  DarAccesoJugadorDto,
  ResponderEncuestaSalidaDto,
  ResponderPreguntaFamiliaDto,
  TemporadaQuery,
} from './dto';
import { enviarFoto } from './fotos.controller';
import { FamiliaService } from './familia.service';
import { PartidosPanelService } from './partidos-panel.service';
import type { SesionActiva } from './sesiones.service';

const uuid = new ParseUUIDPipe();

function padre(sesion: SesionActiva): string {
  if (sesion.cara !== 'familia') throw new ForbiddenException('Entra con la cara de familia');

  return sesion.usuarioId;
}

type RequestConRawBody = Request & { rawBody?: Buffer };

async function leerCuerpoBinario(req: RequestConRawBody, maxBytes: number): Promise<Buffer> {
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
    private readonly anuncios: AnunciosService,
    private readonly comprobantes: ComprobantesService,
    private readonly autorizaciones: AutorizacionesService,
    private readonly encuestas: EncuestasService,
    private readonly partidosPanel: PartidosPanelService,
    private readonly accesosJugador: AccesosJugadorService,
    private readonly fotosComunidad: ComunidadFotosService,
    @Optional() private readonly invitada?: AcademiaInvitadaService,
    @Optional() private readonly torneosPublico?: TorneoPublicoService,
  ) {}

  @Get('torneos')
  async torneos(@Sesion() sesion: SesionActiva) {
    const lista = this.torneosPublico
      ? await this.torneosPublico.torneosDeFamilia(padre(sesion))
      : [];
    return { torneos: lista };
  }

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

  @Get('hijos/:personaId/partidos')
  async partidosHijo(
    @Sesion() sesion: SesionActiva,
    @Param('personaId', uuid) personaId: string,
    @Query() query: TemporadaQuery,
  ) {
    const usuarioId = padre(sesion);
    const { equipoIds } = await this.familia.equiposDeHijo(usuarioId, personaId);
    const partidos = await this.partidosPanel.deHijo(equipoIds, query.temporada);

    return {
      ...partidos,
      jugados: await this.fotosComunidad.conCantidadDeFotos(partidos.jugados, {
        cara: 'familia',
        usuarioId,
      }),
    };
  }

  /** La ficha del partido para padres: el equipo y su hijo, sin otros niños. */
  @Get('hijos/:personaId/partidos/:partidoId')
  async fichaPartidoHijo(
    @Sesion() sesion: SesionActiva,
    @Param('personaId', uuid) personaId: string,
    @Param('partidoId', uuid) partidoId: string,
  ) {
    const { equipoIds, jugadorIds } = await this.familia.equiposDeHijo(padre(sesion), personaId);

    return { ficha: await this.partidosPanel.fichaDeHijo(equipoIds, jugadorIds, partidoId) };
  }

  @Put('hijos/:personaId/foto')
  async actualizarFoto(
    @Sesion() sesion: SesionActiva,
    @Param('personaId', uuid) personaId: string,
    @Body() cuerpo: ActualizarFotoDto,
  ) {
    return this.familia.actualizarFoto(padre(sesion), personaId, cuerpo.fotoUrl, cuerpo.autorizado);
  }

  /**
   * Subida directa de archivo de imagen (JPG, PNG o WebP, máximo 5 MB) para
   * almacenar la foto autorizada del menor en Cloudflare R2 (bucket privado).
   */
  @Post('hijos/:personaId/foto/archivo')
  async subirFotoArchivo(
    @Sesion() sesion: SesionActiva,
    @Param('personaId', uuid) personaId: string,
    @Query('autorizado') autorizadoQuery: string | undefined,
    @Headers('x-autorizado-ley-1581') autorizadoHeader: string | undefined,
    @Req() req: RequestConRawBody,
  ) {
    const usuarioId = padre(sesion);
    const autorizado =
      autorizadoQuery === 'true' ||
      autorizadoQuery === '1' ||
      autorizadoHeader === 'true' ||
      autorizadoHeader === '1';

    const contenido = await leerCuerpoBinario(req, MAX_BYTES_FOTO);
    return this.familia.subirFotoArchivo(usuarioId, personaId, contenido, autorizado);
  }

  /** Si el hijo puede entrar a su propia vista y en qué aparatos está conectado. */
  @Get('hijos/:personaId/acceso-jugador')
  async accesoJugador(@Sesion() sesion: SesionActiva, @Param('personaId', uuid) personaId: string) {
    return this.accesosJugador.estado(padre(sesion), personaId);
  }

  /** Autoriza (Ley 1581) y saca un enlace de un solo uso para el hijo. */
  @Post('hijos/:personaId/acceso-jugador')
  async darAccesoJugador(
    @Sesion() sesion: SesionActiva,
    @Param('personaId', uuid) personaId: string,
    @Body() cuerpo: DarAccesoJugadorDto,
  ) {
    return this.accesosJugador.crear(padre(sesion), personaId, cuerpo.autorizado);
  }

  /** Quita todos los aparatos y revoca la autorización. */
  @Delete('hijos/:personaId/acceso-jugador')
  @HttpCode(HttpStatus.NO_CONTENT)
  async quitarAccesoJugador(
    @Sesion() sesion: SesionActiva,
    @Param('personaId', uuid) personaId: string,
  ): Promise<void> {
    await this.accesosJugador.quitarTodo(padre(sesion), personaId);
  }

  @Delete('hijos/:personaId/acceso-jugador/:accesoId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async quitarAparatoJugador(
    @Sesion() sesion: SesionActiva,
    @Param('personaId', uuid) personaId: string,
    @Param('accesoId', uuid) accesoId: string,
  ): Promise<void> {
    await this.accesosJugador.quitarAparato(padre(sesion), personaId, accesoId);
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
    const usuarioId = padre(sesion);
    const [comunicados, anuncios] = await Promise.all([
      this.comunicados.listarParaFamilia(usuarioId),
      this.anuncios.listarParaFamilia(usuarioId),
    ]);

    return { comunicados, anuncios };
  }

  @Get('anuncios/imagenes/:imagenId')
  async imagenAnuncio(
    @Sesion() sesion: SesionActiva,
    @Param('imagenId', new ParseUUIDPipe()) imagenId: string,
    @Res() respuesta: Response,
  ): Promise<void> {
    enviarFoto(respuesta, await this.anuncios.imagenDeFamilia(padre(sesion), imagenId));
  }

  @Get('autorizacion')
  async estadoAutorizacion(@Sesion() sesion: SesionActiva) {
    return { hijos: await this.autorizaciones.estadoParaUsuario(padre(sesion)) };
  }

  @Put('autorizacion')
  async actualizarAutorizacion(
    @Sesion() sesion: SesionActiva,
    @Body() cuerpo: ActualizarAutorizacionFamiliaDto,
  ) {
    const hijos = await this.autorizaciones.actualizarParaUsuario({
      usuarioId: padre(sesion),
      personaId: cuerpo.personaId,
      autorizado: cuerpo.autorizado,
      canal: 'panel',
    });
    return { hijos };
  }

  /** Estado de autorización Ley 1581 para fotos en Comunidad (`foto_comunidad`). */
  @Get('autorizaciones/foto-comunidad')
  async estadoAutorizacionFotoComunidad(@Sesion() sesion: SesionActiva) {
    return {
      hijos: await this.autorizaciones.estadoParaUsuario(padre(sesion), 'foto_comunidad'),
    };
  }

  /**
   * Otorga o revoca `foto_comunidad`. Al revocar, las fotos donde aparezca
   * marcado el menor se ocultan de inmediato en todas las vistas.
   */
  @Put('autorizaciones/foto-comunidad')
  async actualizarAutorizacionFotoComunidad(
    @Sesion() sesion: SesionActiva,
    @Body() cuerpo: ActualizarAutorizacionFamiliaDto,
  ) {
    const hijos = await this.autorizaciones.actualizarParaUsuario({
      usuarioId: padre(sesion),
      personaId: cuerpo.personaId,
      autorizado: cuerpo.autorizado,
      canal: 'panel',
      tipo: 'foto_comunidad',
    });
    return { hijos };
  }

  @Get('preguntas')
  async preguntasPendientes(@Sesion() sesion: SesionActiva) {
    const res = await this.encuestas.pendientesParaUsuario(padre(sesion));
    if (!this.invitada) return res;
    const academiaIds = [
      ...res.preguntas.map((p) => p.academiaId),
      ...res.encuestasSalida.map((e) => e.academiaId),
    ];
    if (!academiaIds.length) return res;
    const sinEncuestas = await this.invitada.academiasSinCobrosNiEncuestasFamilia(academiaIds);
    if (!sinEncuestas.size) return res;
    return {
      preguntas: res.preguntas.filter((p) => !sinEncuestas.has(p.academiaId)),
      encuestasSalida: res.encuestasSalida.filter((e) => !sinEncuestas.has(e.academiaId)),
    };
  }

  @Post('preguntas/:preguntaId/responder')
  async responderPregunta(
    @Sesion() sesion: SesionActiva,
    @Param('preguntaId', uuid) preguntaId: string,
    @Body() cuerpo: ResponderPreguntaFamiliaDto,
  ) {
    return this.encuestas.responderPregunta({
      preguntaId,
      usuarioId: padre(sesion),
      valorCodigo: cuerpo.valorCodigo,
      textoLibre: cuerpo.textoLibre,
      canal: 'panel',
    });
  }

  @Post('encuestas-salida/:encuestaId/responder')
  async responderEncuestaSalida(
    @Sesion() sesion: SesionActiva,
    @Param('encuestaId', uuid) encuestaId: string,
    @Body() cuerpo: ResponderEncuestaSalidaDto,
  ) {
    return this.encuestas.responderEncuestaSalida({
      encuestaId,
      usuarioId: padre(sesion),
      motivoPrincipal: cuerpo.motivoPrincipal,
      motivoOtro: cuerpo.motivoOtro,
      disfrute: cuerpo.disfrute,
      volverian: cuerpo.volverian,
    });
  }
}
