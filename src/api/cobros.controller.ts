import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { CobrosService } from '../cobros/cobros.service';
import { ComprobantesService } from '../cobros/comprobantes.service';
import { nombreDeArchivo } from '../pdf/documento';
import { renderizarPdf } from '../pdf/render';
import { AccesoService } from './acceso.service';
import { AutenticadoGuard, Sesion } from './autenticado.guard';
import {
  AnularCuentaCobroDto,
  CobroPuntualDto,
  ConfigurarCobrosDto,
  DescuentoNinoDto,
  RegistrarPagoCobroDto,
  ValorEquipoDto,
} from './dto';
import type { SesionActiva } from './sesiones.service';

const uuid = new ParseUUIDPipe();

function adminStaff(sesion: SesionActiva): string {
  if (sesion.cara !== 'academia' || sesion.equipoInvitadoId) {
    throw new ForbiddenException('Entra con una cuenta de academia');
  }

  return sesion.usuarioId;
}

/**
 * Cobros a las familias desde el panel (`/api/v1/academias/:academiaId/cobros/*`):
 * configuración, mensualidades por equipo, becas/descuentos, cobros puntuales,
 * pagos/abonos, anulación/corrección y PDFs de comprobante y paz y salvo.
 */
@Controller('api/v1/academias/:academiaId/cobros')
@UseGuards(AutenticadoGuard)
export class CobrosApiController {
  constructor(
    private readonly acceso: AccesoService,
    private readonly cobros: CobrosService,
    private readonly comprobantes: ComprobantesService,
  ) {}

  @Get('configuracion')
  async configuracion(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
  ) {
    await this.acceso.exigirPermiso(adminStaff(sesion), academiaId, 'cobros_cartera');

    const [configuracion, valoresEquipo, ninos] = await Promise.all([
      this.cobros.configuracion(academiaId),
      this.cobros.valoresEquipo(academiaId),
      this.cobros.ninosActivos(academiaId),
    ]);

    return { configuracion, valoresEquipo, ninos };
  }

  @Put('configuracion')
  async actualizarConfiguracion(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Body() cuerpo: ConfigurarCobrosDto,
  ) {
    const usuarioId = adminStaff(sesion);
    await this.acceso.exigirPermiso(usuarioId, academiaId, 'cobros_cartera', {
      escritura: true,
      ambito: 'cobros',
    });

    const cambios: Parameters<CobrosService['configurar']>[1][] = [];

    if (cuerpo.valorMensualidad !== undefined) {
      cambios.push({ campo: 'valor', valor: cuerpo.valorMensualidad });
    }
    if (cuerpo.diaVencimiento !== undefined) {
      cambios.push({ campo: 'vencimiento', dia: cuerpo.diaVencimiento });
    }
    if (cuerpo.prontoPago !== undefined) {
      cambios.push({ campo: 'pronto_pago', prontoPago: cuerpo.prontoPago });
    }
    if (cuerpo.instruccionesPago !== undefined) {
      cambios.push({ campo: 'instrucciones', texto: cuerpo.instruccionesPago });
    }
    if (cuerpo.sumarValorYako !== undefined) {
      cambios.push({ campo: 'valor_yako', sumar: cuerpo.sumarValorYako });
    }
    if (cuerpo.valorYakoFamilia !== undefined) {
      cambios.push({ campo: 'valor_yako_familia', valor: cuerpo.valorYakoFamilia });
    }

    const res = await this.cobros.configurarVarios(academiaId, cambios, usuarioId);
    if (res.tipo === 'invalido') {
      throw new BadRequestException(`Valor inválido en configuración (${res.motivo})`);
    }

    return { configuracion: await this.cobros.configuracion(academiaId) };
  }

  @Post('activar')
  async activar(@Sesion() sesion: SesionActiva, @Param('academiaId', uuid) academiaId: string) {
    const usuarioId = adminStaff(sesion);
    await this.acceso.exigirPermiso(usuarioId, academiaId, 'cobros_cartera', {
      escritura: true,
      ambito: 'cobros',
    });

    const res = await this.cobros.activar(academiaId, usuarioId);
    if (res.tipo === 'sin_valor') {
      throw new BadRequestException('Configura primero el valor de la mensualidad');
    }

    return res;
  }

  @Post('pausar')
  async pausar(@Sesion() sesion: SesionActiva, @Param('academiaId', uuid) academiaId: string) {
    const usuarioId = adminStaff(sesion);
    await this.acceso.exigirPermiso(usuarioId, academiaId, 'cobros_cartera', {
      escritura: true,
      ambito: 'cobros',
    });

    await this.cobros.pausar(academiaId, usuarioId);
    return { pausado: true };
  }

  @Put('equipos/:equipoId')
  async guardarValorEquipo(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('equipoId', uuid) equipoId: string,
    @Body() cuerpo: ValorEquipoDto,
  ) {
    await this.acceso.exigirPermiso(adminStaff(sesion), academiaId, 'cobros_cartera', {
      escritura: true,
      ambito: 'cobros',
    });

    const ok = await this.cobros.guardarValorEquipo(academiaId, equipoId, cuerpo.valor);
    if (!ok) throw new NotFoundException('Equipo no encontrado');

    return { equipoId, valor: cuerpo.valor };
  }

  @Put('ninos/:personaId/descuento')
  async guardarDescuento(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('personaId', uuid) personaId: string,
    @Body() cuerpo: DescuentoNinoDto,
  ) {
    const usuarioId = adminStaff(sesion);
    await this.acceso.exigirPermiso(usuarioId, academiaId, 'cobros_cartera', {
      escritura: true,
      ambito: 'cobros',
    });

    const descuento =
      cuerpo.tipo === null
        ? null
        : cuerpo.tipo === 'beca'
          ? ({ tipo: 'beca' } as const)
          : cuerpo.tipo === 'porcentaje'
            ? ({ tipo: 'porcentaje', valor: cuerpo.valor ?? -1 } as const)
            : ({ tipo: 'valor_fijo', valor: cuerpo.valor ?? -1 } as const);

    const ok = await this.cobros.guardarDescuento(academiaId, personaId, descuento, usuarioId);
    if (!ok) throw new BadRequestException('Niño no encontrado o descuento inválido');

    return { personaId, descuento };
  }

  @Post('puntuales')
  async crearPuntual(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Body() cuerpo: CobroPuntualDto,
  ) {
    const usuarioId = adminStaff(sesion);
    await this.acceso.exigirPermiso(usuarioId, academiaId, 'cobros_cartera', {
      escritura: true,
      ambito: 'cobros',
    });

    const destino =
      cuerpo.alcance === 'academia'
        ? ({ tipo: 'academia' } as const)
        : cuerpo.alcance === 'equipo'
          ? cuerpo.equipoId
            ? ({ tipo: 'equipo', equipoId: cuerpo.equipoId } as const)
            : null
          : cuerpo.personaId
            ? ({ tipo: 'nino', personaId: cuerpo.personaId } as const)
            : null;

    if (!destino) throw new BadRequestException('Falta el destino para el cobro puntual');

    const res = await this.cobros.crearCobroPuntual({
      academiaId,
      concepto: cuerpo.concepto,
      descripcion: cuerpo.descripcion ?? null,
      valor: cuerpo.valor,
      venceEn: cuerpo.venceEn,
      destino,
      usuarioId,
      solicitud: cuerpo.solicitud,
    });

    if (res.tipo === 'invalido') {
      throw new BadRequestException(`Datos inválidos en cobro puntual (${res.motivo})`);
    }
    if (res.tipo === 'sin_ninos') {
      throw new BadRequestException('No hay niños activos para el destino elegido');
    }

    return res;
  }

  @Get('ninos/:personaId/cuentas')
  async cuentasNino(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('personaId', uuid) personaId: string,
  ) {
    await this.acceso.exigirPermiso(adminStaff(sesion), academiaId, 'cobros_cartera');

    const [pendientes, pagos] = await Promise.all([
      this.cobros.pendientesDe(academiaId, personaId),
      this.cobros.pagosRegistradosDe(academiaId, personaId),
    ]);

    return { pendientes, pagos };
  }

  @Post('cuentas/:cuentaId/pagos')
  async registrarPago(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('cuentaId', uuid) cuentaId: string,
    @Body() cuerpo: RegistrarPagoCobroDto,
  ) {
    const usuarioId = adminStaff(sesion);
    await this.acceso.exigirPermiso(usuarioId, academiaId, 'cobros_cartera', {
      escritura: true,
      ambito: 'cobros',
    });

    const res = await this.cobros.registrarPago({
      academiaId,
      cuentaId,
      monto: cuerpo.monto,
      medio: cuerpo.medio,
      fecha: cuerpo.fecha,
      referencia: cuerpo.referencia ?? null,
      usuarioId,
    });

    if (res.tipo === 'no_existe') throw new NotFoundException('Cuenta de cobro no encontrada');
    if (res.tipo === 'no_pendiente') throw new ConflictException('La cuenta no está pendiente');
    if (res.tipo === 'excede') {
      throw new BadRequestException(`El monto excede el saldo pendiente (${res.saldo})`);
    }
    if (res.tipo === 'monto_invalido' || res.tipo === 'fecha_invalida') {
      throw new BadRequestException(`Pago inválido (${res.tipo})`);
    }

    return res;
  }

  @Post('cuentas/:cuentaId/anular')
  async anular(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('cuentaId', uuid) cuentaId: string,
    @Body() cuerpo: AnularCuentaCobroDto,
  ) {
    const usuarioId = adminStaff(sesion);
    await this.acceso.exigirPermiso(usuarioId, academiaId, 'cobros_cartera', {
      escritura: true,
      ambito: 'cobros',
    });

    const res =
      cuerpo.motivo === 'reemitir'
        ? await this.cobros.reemitir(academiaId, cuentaId, usuarioId)
        : await this.cobros.anular(academiaId, cuentaId, usuarioId);

    if (res.tipo === 'no_existe') throw new NotFoundException('Cuenta de cobro no encontrada');
    if (res.tipo === 'tiene_pagos') {
      throw new ConflictException('No se puede anular una cuenta que ya tiene pagos registrados');
    }

    return res;
  }

  @Get('pagos/:pagoId/comprobante')
  async comprobante(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('pagoId', uuid) pagoId: string,
    @Res() respuesta: Response,
  ): Promise<void> {
    const usuarioId = adminStaff(sesion);
    await this.acceso.exigirPermiso(usuarioId, academiaId, 'cobros_cartera');

    const doc = await this.comprobantes.documentoComprobante(pagoId, usuarioId, {
      academiaId,
      soloAdmin: true,
      autorizadoPorPanel: true,
    });
    if (!doc) throw new NotFoundException('Comprobante no encontrado');

    const pdf = await renderizarPdf(doc);
    respuesta.setHeader('Content-Type', 'application/pdf');
    respuesta.setHeader('Content-Disposition', `inline; filename="${nombreDeArchivo(doc)}"`);
    respuesta.send(pdf);
  }

  @Get('ninos/:personaId/paz-y-salvo')
  async pazYSalvo(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('personaId', uuid) personaId: string,
    @Res() respuesta: Response,
  ): Promise<void> {
    const usuarioId = adminStaff(sesion);
    await this.acceso.exigirPermiso(usuarioId, academiaId, 'cobros_cartera');

    const res = await this.comprobantes.documentoPazYSalvo(personaId, usuarioId, undefined, {
      academiaId,
      soloAdmin: true,
      autorizadoPorPanel: true,
    });
    if (res.tipo === 'no_disponible') throw new NotFoundException('Niño no encontrado');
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
}
