/**
 * Registra a mano el pago de una factura de Yako (transferencia), mientras no
 * hay pasarela:
 *
 *   pnpm build && pnpm admin:pago <facturaId> <monto> <referencia>
 *
 * Corre desde `dist/` (compilado con tsc) porque la inyección de Nest
 * necesita la metadata de los decoradores, que `tsx` no emite.
 *
 * La referencia es el comprobante: el mismo no se registra dos veces. Si la
 * factura era la que dejaba la academia en solo lectura, sale de ahí en el
 * acto, y los admins reciben el aviso por Telegram.
 *
 * Levanta solo lo necesario (base, facturación y el envío de Telegram): no
 * registra el webhook ni publica el menú del bot.
 */
import 'reflect-metadata';
import { Module, type OnModuleInit } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ChannelRegistry } from '../channels/channel.registry';
import { TelegramAdapter } from '../channels/telegram/telegram.adapter';
import { ConfigModule } from '../config/config.module';
import { DbModule } from '../db/db.module';
import { FacturacionService } from '../facturacion/facturacion.service';
import { NotificadorService } from '../facturacion/notificador.service';
import { NinosService } from '../ninos/ninos.service';

@Module({
  imports: [ConfigModule, DbModule],
  providers: [
    FacturacionService,
    NinosService,
    NotificadorService,
    TelegramAdapter,
    ChannelRegistry,
  ],
})
class ScriptPagoModule implements OnModuleInit {
  constructor(
    private readonly registro: ChannelRegistry,
    private readonly telegram: TelegramAdapter,
  ) {}

  onModuleInit(): void {
    this.registro.registrar(this.telegram);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function main(): Promise<void> {
  const [facturaId, montoTexto, referencia] = process.argv.slice(2);
  const monto = Number(montoTexto);

  if (
    !facturaId ||
    !UUID.test(facturaId) ||
    !Number.isInteger(monto) ||
    monto <= 0 ||
    !referencia
  ) {
    console.error('Uso: pnpm admin:pago <facturaId> <monto en pesos, sin puntos> <referencia>');
    process.exitCode = 1;
    return;
  }

  const app = await NestFactory.createApplicationContext(ScriptPagoModule, {
    logger: ['error', 'warn'],
  });

  try {
    const resultado = await app
      .get(FacturacionService)
      .registrarPago({ facturaId, monto, referencia: referencia.trim(), medio: 'manual' });

    const mensajes: Record<typeof resultado.tipo, string> = {
      registrado: `Pago registrado. Estado de la cuenta: ${'estado' in resultado ? resultado.estado : ''}`,
      no_existe: 'No existe una factura con ese id.',
      ya_pagada: 'La factura ya estaba pagada: no se registró nada.',
      anulada: 'La factura está anulada: no se registró nada.',
      monto_insuficiente: `El monto no cubre la factura (total: ${'total' in resultado ? resultado.total : ''}).`,
      referencia_repetida: 'Esa referencia ya se usó en otro pago: no se registró nada.',
      datos_invalidos: 'El monto debe ser un entero positivo y la referencia no puede ir vacía.',
    };

    console.log(mensajes[resultado.tipo]);

    if (resultado.tipo !== 'registrado') process.exitCode = 1;
  } finally {
    await app.close();
  }
}

void main();
