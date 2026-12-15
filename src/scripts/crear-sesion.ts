/**
 * Abre una sesión del panel para un usuario, mientras no está el ingreso con
 * WhatsApp (entrega 2 de la Fase 2):
 *
 *   pnpm build && pnpm admin:sesion <usuarioId | telegram:<id>> [academia|familia]
 *
 * Imprime el token una sola vez (la base guarda solo su hash). Se usa como
 * `Authorization: Bearer <token>` o en la cookie `yako_sesion`. Quien corre
 * esto ya tiene acceso a la base, así que no abre ninguna puerta nueva. Para
 * cerrarla: `POST /api/v1/auth/salir` con ese token.
 */
import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { and, eq } from 'drizzle-orm';
import { SesionesService } from '../api/sesiones.service';
import { ConfigModule } from '../config/config.module';
import { DbModule } from '../db/db.module';
import { DbService } from '../db/db.service';
import { identidadesUsuario, usuarios } from '../db/schema';

@Module({ imports: [ConfigModule, DbModule], providers: [SesionesService] })
class ScriptSesionModule {}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function main(): Promise<void> {
  const [quien, caraTexto = 'academia'] = process.argv.slice(2);
  const telegram = /^telegram:(\d{1,20})$/.exec(quien ?? '');

  if (!quien || (!UUID.test(quien) && !telegram) || !['academia', 'familia'].includes(caraTexto)) {
    console.error('Uso: pnpm admin:sesion <usuarioId | telegram:<id>> [academia|familia]');
    process.exitCode = 1;
    return;
  }

  const app = await NestFactory.createApplicationContext(ScriptSesionModule, {
    logger: ['error', 'warn'],
  });

  try {
    const db = app.get(DbService).db;
    const [usuario] = telegram
      ? await db
          .select({ id: usuarios.id, nombre: usuarios.nombre })
          .from(identidadesUsuario)
          .innerJoin(usuarios, eq(usuarios.id, identidadesUsuario.usuarioId))
          .where(
            and(
              eq(identidadesUsuario.canal, 'telegram'),
              eq(identidadesUsuario.canalUserId, telegram[1]),
            ),
          )
          .limit(1)
      : await db
          .select({ id: usuarios.id, nombre: usuarios.nombre })
          .from(usuarios)
          .where(eq(usuarios.id, quien))
          .limit(1);

    if (!usuario) {
      console.error('No existe ese usuario.');
      process.exitCode = 1;
      return;
    }

    const { token, sesion } = await app
      .get(SesionesService)
      .crear(usuario.id, caraTexto as 'academia' | 'familia', 'script admin:sesion');

    console.log(
      `Sesión de ${usuario.nombre} (${sesion.cara}), vence ${sesion.venceEn.toISOString()}`,
    );
    console.log(token);
  } finally {
    await app.close();
  }
}

void main();
