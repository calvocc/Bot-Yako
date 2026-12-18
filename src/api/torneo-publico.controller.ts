import { Controller, Get, Param, Query } from '@nestjs/common';
import { TorneoPublicoService } from '../torneos/publico.service';
import { InscripcionesQuery } from './torneos.dto';

/**
 * Página pública del campeonato sin ingreso (`/api/v1/torneos-publicos/:slug`, Fase 4E).
 * Nunca expone datos sensibles ni resultados sin aprobar; aplica Ley 1581 a menores.
 */
@Controller('api/v1/torneos-publicos')
export class TorneoPublicoController {
  constructor(private readonly publico: TorneoPublicoService) {}

  @Get(':slug')
  obtener(@Param('slug') slug: string, @Query() query: InscripcionesQuery) {
    return this.publico.obtenerPorSlug(slug, query.categoriaId);
  }
}
