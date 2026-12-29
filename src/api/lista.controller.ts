import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { AutenticadoGuard, Sesion } from './autenticado.guard';
import { AgregarEntrenamientoDto, FechaParam, GuardarListaDto } from './dto';
import { ListaService } from './lista.service';
import type { SesionActiva } from './sesiones.service';

const uuid = new ParseUUIDPipe();

/** Pasar lista. Va por fecha y no por id: sin señal, el entrenamiento de hoy aún no existe. */
@Controller('api/v1/equipos/:equipoId')
@UseGuards(AutenticadoGuard)
export class ListaController {
  constructor(private readonly lista: ListaService) {}

  @Get('lista')
  ver(@Sesion() sesion: SesionActiva, @Param('equipoId', uuid) equipoId: string) {
    return this.lista.ver(sesion, equipoId);
  }

  @Put('lista/:fecha')
  guardar(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', uuid) equipoId: string,
    @Param() { fecha }: FechaParam,
    @Body() { marcas }: GuardarListaDto,
  ) {
    return this.lista.guardar(sesion, equipoId, fecha, marcas);
  }

  @Post('entrenamientos')
  @HttpCode(HttpStatus.OK)
  agregar(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', uuid) equipoId: string,
    @Body() cuerpo: AgregarEntrenamientoDto,
  ) {
    return this.lista.agregar(sesion, equipoId, cuerpo);
  }
}
