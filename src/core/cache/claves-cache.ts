/**
 * Claves compartidas de `CacheRapidaService` entre módulos.
 *
 * Centralizarlas evita dependencias circulares entre `OrganizacionModule`
 * (`JugadoresService`) y `PartidosModule` (`CachePartidoVivoService`,
 * `AlineacionService`, `TiemposService`, `PartidosService`).
 */
export function clavePlantillaActiva(equipoId: string): string {
  return `plantilla-activa:${equipoId}`;
}

export function claveEnCancha(partidoId: string): string {
  return `encancha:${partidoId}`;
}

export function claveEstadoPartido(partidoId: string): string {
  return `partido-vivo:${partidoId}`;
}
