import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import { AppModule } from '../src/app.module';
import { DbService } from '../src/db/db.service';

/**
 * Supabase publica el esquema `public` en su API de datos: una tabla sin RLS se
 * puede leer y escribir con la clave pública. Drizzle no lo activa solo, hay
 * que escribirlo en la migración de cada tabla nueva.
 */
describe('Seguridad de las tablas (e2e)', () => {
  it('todas tienen RLS, y las vistas respetan el de sus tablas', async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const app = modulo.createNestApplication();
    await app.init();

    try {
      const filas = await app.get(DbService).db.execute<{ nombre: string }>(sql`
        select c.relname as nombre
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public'
          and (
            (c.relkind in ('r', 'p') and not c.relrowsecurity)
            or (c.relkind = 'v'
              and not coalesce(c.reloptions, '{}') && array['security_invoker=true', 'security_invoker=on'])
            or c.relkind = 'm'
          )
        order by 1`);

      expect(filas.map((r) => r.nombre)).toEqual([]);
    } finally {
      await app.close();
    }
  });
});
