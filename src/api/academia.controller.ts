import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CobrosService } from '../cobros/cobros.service';
import { AccesoService } from './acceso.service';
import { AutenticadoGuard, Sesion } from './autenticado.guard';
import {
  AsignarEquipoDto,
  BuscarEquiposQuery,
  CrearCategoriaDto,
  CrearSedeDto,
  GuardarAcudientesDto,
  ListarNinosQuery,
} from './dto';
import { PanelService } from './panel.service';
import type { SesionActiva } from './sesiones.service';

// Sin versión, igual que `@IsUUID()` en los DTO.
const uuid = new ParseUUIDPipe();

/**
 * El usuario de una sesión de la academia. Una sesión de familia no entra
 * acá aunque el papá también sea entrenador: elige la cara al ingresar.
 */
function staff(sesion: SesionActiva): string {
  if (sesion.cara !== 'academia') throw new ForbiddenException('Entra con la cara de academia');

  return sesion.usuarioId;
}

/**
 * Panel de la academia (`/api/v1`). Reglas de acceso:
 * - Equipos y asistencia: cualquier rol; el admin ve todos los equipos, los
 *   demás solo los suyos.
 * - Niños, acudientes y cartera: solo admin (tienen celulares y pagos).
 * - Escribir (acudientes, sedes, categorías): admin y academia al día.
 */
@Controller('api/v1')
@UseGuards(AutenticadoGuard)
export class AcademiaController {
  constructor(
    private readonly acceso: AccesoService,
    private readonly panel: PanelService,
    private readonly cobros: CobrosService,
  ) {}

  @Get('academias/:academiaId/equipos')
  async equipos(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Query() query: BuscarEquiposQuery,
  ) {
    const acceso = await this.acceso.exigirAcademia(staff(sesion), academiaId, 'viewer');

    return {
      equipos: await this.panel.equipos(
        academiaId,
        acceso.rol === 'admin' ? null : acceso.equipoIds,
        query.q,
      ),
    };
  }

  @Patch('academias/:academiaId/equipos/:equipoId')
  async asignarEquipo(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('equipoId', uuid) equipoId: string,
    @Body() cuerpo: AsignarEquipoDto,
  ) {
    await this.acceso.exigirEscritura(staff(sesion), academiaId, 'admin');
    await this.panel.asignarEquipo(academiaId, equipoId, cuerpo);

    const [equipo] = await this.panel.equipos(academiaId, [equipoId]);
    return { equipo };
  }

  @Get('equipos/:equipoId/asistencia')
  async asistencia(@Sesion() sesion: SesionActiva, @Param('equipoId', uuid) equipoId: string) {
    await this.acceso.exigirEquipo(staff(sesion), equipoId, 'viewer');

    return this.panel.asistencia(equipoId);
  }

  @Get('academias/:academiaId/ninos')
  async ninos(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Query() query: ListarNinosQuery,
  ) {
    await this.acceso.exigirAcademia(staff(sesion), academiaId, 'admin');

    return this.panel.directorio(academiaId, {
      q: query.q,
      pestana: query.pestana,
      equipoId: query.equipo,
      categoriaId: query.categoria,
      pagos: query.pagos,
      pagina: query.pagina,
    });
  }

  @Get('academias/:academiaId/ninos/:personaId')
  async nino(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('personaId', uuid) personaId: string,
  ) {
    await this.acceso.exigirAcademia(staff(sesion), academiaId, 'admin');

    return { nino: await this.panel.ficha(academiaId, personaId) };
  }

  @Put('academias/:academiaId/ninos/:personaId/acudientes')
  async acudientes(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('personaId', uuid) personaId: string,
    @Body() cuerpo: GuardarAcudientesDto,
  ) {
    await this.acceso.exigirEscritura(staff(sesion), academiaId, 'admin');

    return {
      acudientes: await this.panel.guardarAcudientes(
        academiaId,
        personaId,
        cuerpo.acudientes,
        sesion.usuarioId,
      ),
    };
  }

  @Get('academias/:academiaId/cartera')
  async cartera(@Sesion() sesion: SesionActiva, @Param('academiaId', uuid) academiaId: string) {
    await this.acceso.exigirAcademia(staff(sesion), academiaId, 'admin');

    return this.cobros.cartera(academiaId);
  }

  @Get('academias/:academiaId/sedes')
  async sedes(@Sesion() sesion: SesionActiva, @Param('academiaId', uuid) academiaId: string) {
    await this.acceso.exigirAcademia(staff(sesion), academiaId, 'viewer');

    return { sedes: await this.panel.sedes(academiaId) };
  }

  @Post('academias/:academiaId/sedes')
  async crearSede(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Body() cuerpo: CrearSedeDto,
  ) {
    await this.acceso.exigirEscritura(staff(sesion), academiaId, 'admin');

    return { sede: await this.panel.crearSede(academiaId, cuerpo.nombre, cuerpo.direccion) };
  }

  @Get('academias/:academiaId/categorias')
  async categorias(@Sesion() sesion: SesionActiva, @Param('academiaId', uuid) academiaId: string) {
    await this.acceso.exigirAcademia(staff(sesion), academiaId, 'viewer');

    return { categorias: await this.panel.categorias(academiaId) };
  }

  @Post('academias/:academiaId/categorias')
  async crearCategoria(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Body() cuerpo: CrearCategoriaDto,
  ) {
    await this.acceso.exigirEscritura(staff(sesion), academiaId, 'admin');

    return {
      categoria: await this.panel.crearCategoria(academiaId, cuerpo.nombre, cuerpo.orden),
    };
  }
}
