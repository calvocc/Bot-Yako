import { Body, Controller, Delete, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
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
  constructor(private readonly admin: AdminService) {}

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
}
