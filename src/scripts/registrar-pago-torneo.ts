/**
 * Registra a mano el pago por transferencia de un torneo de organizador aliado:
 *
 *   pnpm build && node dist/scripts/registrar-pago-torneo.js <torneoId> <referencia>
 *
 * La referencia es única: repetir el comando con el mismo comprobante no duplica el pago.
 */
import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ConfigModule } from '../config/config.module';
import { DbModule } from '../db/db.module';
import { IdentidadModule } from '../identidad/identidad.module';
import { AliadosService } from '../torneos/aliados.service';
import { TorneosService } from '../torneos/torneos.service';

@Module({
  imports: [ConfigModule, DbModule, IdentidadModule],
  providers: [TorneosService, AliadosService],
})
class ScriptPagoTorneoModule {}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function main(): Promise<void> {
  const [torneoId, referencia] = process.argv.slice(2);

  if (!torneoId || !UUID.test(torneoId) || !referencia?.trim()) {
    console.error('Uso: node dist/scripts/registrar-pago-torneo.js <torneoId> <referencia>');
    process.exitCode = 1;
    return;
  }

  const app = await NestFactory.createApplicationContext(ScriptPagoTorneoModule, {
    logger: ['error', 'warn'],
  });

  try {
    const aliados = app.get(AliadosService);
    const res = await aliados.registrarPagoManualTorneo(torneoId, referencia);
    console.log(
      `Pago manual registrado: torneo=${res.torneoId} estado=${res.estado} ref=${res.referenciaPago}`,
    );
  } finally {
    await app.close();
  }
}

void main();
