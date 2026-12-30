import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  CrearInsigniaAdminDto,
  CrearRetoAdminDto,
  EditarInsigniaAdminDto,
  EditarRetoAdminDto,
  ProgramarSemanaAdminDto,
  SimularInsigniaAdminDto,
} from './admin-catalogo.dto';
import {
  ActualizarPlanesAcademiaAdminDto,
  ActualizarPlanesFamiliaAdminDto,
  RechazarPagoFamiliaAdminDto,
  RegalarDiasFamiliaAdminDto,
} from '../familias/planes-familia.dto';
import { PlanesFamiliaService } from '../familias/planes-familia.service';
import { AdminCatalogoService } from './admin-catalogo.service';
import {
  AgregarSuperadminDto,
  CambiarPrecioAdminDto,
  DarMasDiasAdminDto,
  RegistrarPagoAdminDto,
} from './admin.dto';
import { AdminService } from './admin.service';
import { AutenticadoGuard, Sesion } from './autenticado.guard';
import type { SesionActiva } from './sesiones.service';
import { SuperadminGuard } from './superadmin.guard';

/**
 * Administración interna de Yako (`/api/v1/admin/*`).
 *
 * Solo responde a superadmins autenticados con passkey. Nunca expone nombres,
 * estadísticas individuales ni fotos de niños.
 */
@Controller('api/v1/admin')
@UseGuards(AutenticadoGuard, SuperadminGuard)
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly catalogo: AdminCatalogoService,
    private readonly planesFamilia: PlanesFamiliaService,
  ) {}

  @Get('inicio')
  inicio() {
    return this.admin.inicio();
  }

  @Get('academias')
  academias() {
    return this.admin.academias();
  }

  @Get('academias/:academiaId')
  academia(@Param('academiaId') academiaId: string) {
    return this.admin.academia(academiaId);
  }

  @Post('academias/:academiaId/pagos')
  registrarPago(
    @Param('academiaId') academiaId: string,
    @Body() dto: RegistrarPagoAdminDto,
    @Sesion() sesion: SesionActiva,
  ) {
    return this.admin.registrarPago(academiaId, dto, sesion.usuarioId);
  }

  @Post('academias/:academiaId/dias')
  darMasDias(
    @Param('academiaId') academiaId: string,
    @Body() dto: DarMasDiasAdminDto,
    @Sesion() sesion: SesionActiva,
  ) {
    return this.admin.darMasDias(academiaId, dto, sesion.usuarioId);
  }

  @Put('academias/:academiaId/precio')
  cambiarPrecio(
    @Param('academiaId') academiaId: string,
    @Body() dto: CambiarPrecioAdminDto,
    @Sesion() sesion: SesionActiva,
  ) {
    return this.admin.cambiarPrecio(academiaId, dto, sesion.usuarioId);
  }

  @Get('acceso')
  acceso() {
    return this.admin.acceso();
  }

  @Post('acceso')
  agregarSuperadmin(@Body() dto: AgregarSuperadminDto, @Sesion() sesion: SesionActiva) {
    return this.admin.agregarSuperadmin(dto, sesion.usuarioId);
  }

  @Delete('acceso/:usuarioId')
  revocarSuperadmin(@Param('usuarioId') usuarioId: string, @Sesion() sesion: SesionActiva) {
    return this.admin.revocarSuperadmin(usuarioId, sesion.usuarioId);
  }

  // ---- Entrega B: Retos e insignias ----

  @Get('retos/semanas')
  semanasRetos() {
    return this.catalogo.semanas();
  }

  @Put('retos/semanas/:semana')
  programarSemana(
    @Param('semana') semana: string,
    @Body() dto: ProgramarSemanaAdminDto,
    @Sesion() sesion: SesionActiva,
  ) {
    return this.catalogo.programarSemana(semana, dto, sesion.usuarioId);
  }

  @Get('retos')
  bibliotecaRetos() {
    return this.catalogo.bibliotecaRetos();
  }

  @Get('retos/:retoId')
  obtenerReto(@Param('retoId') retoId: string) {
    return this.catalogo.obtenerReto(retoId);
  }

  @Post('retos')
  crearReto(@Body() dto: CrearRetoAdminDto, @Sesion() sesion: SesionActiva) {
    return this.catalogo.crearReto(dto, sesion.usuarioId);
  }

  @Patch('retos/:retoId')
  editarReto(
    @Param('retoId') retoId: string,
    @Body() dto: EditarRetoAdminDto,
    @Sesion() sesion: SesionActiva,
  ) {
    return this.catalogo.editarReto(retoId, dto, sesion.usuarioId);
  }

  @Get('insignias')
  insignias() {
    return this.catalogo.insignias();
  }

  @Post('insignias/simular')
  simularInsignia(@Body() dto: SimularInsigniaAdminDto) {
    return this.catalogo.simularInsignia(dto);
  }

  @Post('insignias')
  crearInsignia(@Body() dto: CrearInsigniaAdminDto, @Sesion() sesion: SesionActiva) {
    return this.catalogo.crearInsignia(dto, sesion.usuarioId);
  }

  @Patch('insignias/:clave')
  editarInsignia(
    @Param('clave') clave: string,
    @Body() dto: EditarInsigniaAdminDto,
    @Sesion() sesion: SesionActiva,
  ) {
    return this.catalogo.editarInsignia(clave, dto, sesion.usuarioId);
  }

  // ---- Entrega C: Familias que pagan (Nequi, referidos y días gratis) ----

  @Get('familias')
  familias(@Query('q') q?: string, @Query('pagina') pagina?: string) {
    const num = pagina ? Number(pagina) : undefined;
    return this.planesFamilia.panelAdminFamilias({
      q,
      pagina: num && Number.isFinite(num) ? num : undefined,
    });
  }

  @Post('familias/pagos/:pagoId/aprobar')
  aprobarPagoFamilia(@Param('pagoId') pagoId: string, @Sesion() sesion: SesionActiva) {
    return this.planesFamilia.aprobarPagoAdmin(pagoId, sesion.usuarioId);
  }

  @Post('familias/pagos/:pagoId/rechazar')
  rechazarPagoFamilia(
    @Param('pagoId') pagoId: string,
    @Body() dto: RechazarPagoFamiliaAdminDto,
    @Sesion() sesion: SesionActiva,
  ) {
    return this.planesFamilia.rechazarPagoAdmin(pagoId, dto, sesion.usuarioId);
  }

  @Post('familias/planes/:personaId/regalar-dias')
  regalarDiasFamilia(
    @Param('personaId') personaId: string,
    @Body() dto: RegalarDiasFamiliaAdminDto,
    @Sesion() sesion: SesionActiva,
  ) {
    return this.planesFamilia.regalarDiasAdmin(personaId, dto, sesion.usuarioId);
  }

  @Post('familias/planes/:personaId/cancelar')
  cancelarPlanFamilia(@Param('personaId') personaId: string, @Sesion() sesion: SesionActiva) {
    return this.planesFamilia.cancelarPlanAdmin(personaId, sesion.usuarioId);
  }

  // ---- Configuración editable de planes (Familias y Academias) ----

  @Get('planes')
  configuracionPlanes() {
    return this.planesFamilia.obtenerConfiguracionPlanesAdmin();
  }

  @Put('planes/familias')
  actualizarPlanesFamilia(
    @Body() dto: ActualizarPlanesFamiliaAdminDto,
    @Sesion() sesion: SesionActiva,
  ) {
    return this.planesFamilia.actualizarPlanesFamiliaAdmin(dto, sesion.usuarioId);
  }

  @Put('planes/academias')
  actualizarPlanesAcademia(
    @Body() dto: ActualizarPlanesAcademiaAdminDto,
    @Sesion() sesion: SesionActiva,
  ) {
    return this.planesFamilia.actualizarPlanesAcademiaAdmin(dto, sesion.usuarioId);
  }
}
