import { eq } from 'drizzle-orm';
import type { TypedConfigService } from '../config/config.service';
import type { EjecutorDb } from '../db/db.service';
import { parametrosPlanesFamilia } from '../db/schema';

export interface ParametrosPlanesFamilia {
  partidosCompletosGratis: number;
  jugadorMes: number;
  jugadorAnio: number;
  equipoMes: number;
  equipoAnio: number;
  referidosParaMesGratis: number;
  nequiNumero: string | null;
  nequiTitular: string;
}

/**
 * Lee los parámetros vigentes de planes familiares desde `parametros_planes_familia` (id = 1).
 * Si aún no se han guardado desde `/admin/planes`, cae a los valores del `.env` como respaldo inicial.
 */
export async function leerParametrosPlanesFamilia(
  ejecutor: EjecutorDb,
  config: TypedConfigService,
): Promise<ParametrosPlanesFamilia> {
  const [fila] = await ejecutor
    .select({
      partidosCompletosGratis: parametrosPlanesFamilia.partidosCompletosGratis,
      jugadorMes: parametrosPlanesFamilia.jugadorMes,
      jugadorAnio: parametrosPlanesFamilia.jugadorAnio,
      equipoMes: parametrosPlanesFamilia.equipoMes,
      equipoAnio: parametrosPlanesFamilia.equipoAnio,
      referidosParaMesGratis: parametrosPlanesFamilia.referidosParaMesGratis,
      nequiNumero: parametrosPlanesFamilia.nequiNumero,
      nequiTitular: parametrosPlanesFamilia.nequiTitular,
    })
    .from(parametrosPlanesFamilia)
    .where(eq(parametrosPlanesFamilia.id, 1))
    .limit(1);

  if (fila) return fila;

  return {
    partidosCompletosGratis: config.get('YAKO_FAMILIA_PARTIDOS_COMPLETOS_GRATIS'),
    jugadorMes: config.get('YAKO_JUGADOR_MES'),
    jugadorAnio: config.get('YAKO_JUGADOR_ANIO'),
    equipoMes: config.get('YAKO_EQUIPO_MES'),
    equipoAnio: config.get('YAKO_EQUIPO_ANIO'),
    referidosParaMesGratis: config.get('YAKO_REFERIDOS_PARA_MES_GRATIS'),
    nequiNumero: config.get('YAKO_NEQUI_NUMERO') ?? null,
    nequiTitular: config.get('YAKO_NEQUI_TITULAR'),
  };
}
