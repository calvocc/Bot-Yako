#!/usr/bin/env bash
# Ensaya las migraciones pendientes sobre una COPIA del dump de producción y
# comprueba que no cambió ninguna fila existente (regla de datos del plan).
#
# Uso, desde la raíz del repo y en la rama que se va a fusionar:
#   scripts/ensayar-migracion.sh yako-produccion.dump
#
# Por defecto levanta un Postgres desechable con Docker. Para usar una base
# vacía propia en vez de Docker:
#   ENSAYO_URL=postgres://usuario:clave@localhost:5432/ensayo scripts/ensayar-migracion.sh archivo.dump
#
# Necesita psql y pg_restore (vienen con pg_dump) y pnpm. Nunca se conecta a
# producción: solo lee el archivo. La copia se borra al terminar.
set -euo pipefail

DUMP="${1:-}"
if [[ -z "$DUMP" || ! -f "$DUMP" ]]; then
  echo "Uso: scripts/ensayar-migracion.sh <archivo.dump>" >&2
  exit 2
fi
for herramienta in psql pg_restore pnpm; do
  command -v "$herramienta" >/dev/null || { echo "Falta $herramienta" >&2; exit 2; }
done

TRABAJO="$(mktemp -d)"
CONTENEDOR=""
limpiar() {
  [[ -n "$CONTENEDOR" ]] && docker rm -f "$CONTENEDOR" >/dev/null 2>&1 || true
  rm -rf "$TRABAJO"
}
trap limpiar EXIT

if [[ -n "${ENSAYO_URL:-}" ]]; then
  URL="$ENSAYO_URL"
else
  command -v docker >/dev/null || { echo "Falta Docker (o define ENSAYO_URL)" >&2; exit 2; }
  VERSION="$(pg_restore --list "$DUMP" | sed -n 's/.*Dumped from database version: \([0-9]*\).*/\1/p' | head -1)"
  VERSION="${VERSION:-17}"
  CONTENEDOR="yako-ensayo-$$"
  PUERTO="${ENSAYO_PUERTO:-55432}"
  echo "Levantando Postgres $VERSION desechable en el puerto $PUERTO..."
  docker run -d --name "$CONTENEDOR" -e POSTGRES_PASSWORD=ensayo -p "$PUERTO:5432" "postgres:$VERSION" >/dev/null
  URL="postgres://postgres:ensayo@127.0.0.1:$PUERTO/postgres"
  for _ in $(seq 1 60); do
    psql "$URL" -Atqc 'select 1' >/dev/null 2>&1 && break
    sleep 1
  done
fi

sql() { psql "$URL" -X -At -v ON_ERROR_STOP=1 "$@"; }

if [[ "$(sql -c "select count(*) from information_schema.tables where table_schema = 'public'")" != "0" ]]; then
  echo "La base del ensayo no está vacía: usa una base nueva." >&2
  exit 2
fi

echo "Restaurando el dump (solo los esquemas public y drizzle)..."
sql -c 'create schema if not exists drizzle' >/dev/null
# Los objetos propios de Supabase (roles, extensiones, auth, storage) no
# existen en un Postgres normal y no hacen falta para el ensayo.
pg_restore --dbname="$URL" --no-owner --no-privileges --schema=public --schema=drizzle \
  "$DUMP" 2>"$TRABAJO/restore.log" || true
if [[ -s "$TRABAJO/restore.log" ]]; then
  echo "Avisos de pg_restore (revisar si hay errores de datos):"
  grep -E 'error|ERROR' "$TRABAJO/restore.log" | head -20 || true
fi

# Huella por tabla: filas y md5 del contenido, con las columnas de ANTES de
# migrar (las columnas nuevas no cuentan como cambio).
sql -c "select table_name, string_agg(quote_ident(column_name), ',' order by ordinal_position)
        from information_schema.columns
        where table_schema = 'public'
          and table_name in (select table_name from information_schema.tables
                             where table_schema = 'public' and table_type = 'BASE TABLE')
        group by table_name order by 1" >"$TRABAJO/columnas.txt"

huella() {
  : >"$1"
  while IFS='|' read -r tabla columnas; do
    echo "$tabla|$(sql -c "select count(*), coalesce(md5(string_agg(x::text, '|' order by x::text)), '-')
                          from (select $columnas from public.\"$tabla\") x")" >>"$1"
  done <"$TRABAJO/columnas.txt"
}

huella "$TRABAJO/antes.txt"
TABLAS="$(wc -l <"$TRABAJO/antes.txt" | tr -d ' ')"
FILAS="$(awk -F'|' '{ s += $2 } END { print s + 0 }' "$TRABAJO/antes.txt")"
APLICADAS="$(sql -c 'select count(*) from drizzle.__drizzle_migrations' 2>/dev/null || echo '?')"
echo "Copia restaurada: $TABLAS tablas, $FILAS filas, $APLICADAS migraciones aplicadas."

echo "Aplicando las migraciones de esta rama..."
DATABASE_URL="$URL" DATABASE_MIGRATION_URL="$URL" pnpm -s db:migrate
DESPUES="$(sql -c 'select count(*) from drizzle.__drizzle_migrations')"
echo "Migraciones aplicadas ahora: $DESPUES."

huella "$TRABAJO/despues.txt"
if diff "$TRABAJO/antes.txt" "$TRABAJO/despues.txt" >"$TRABAJO/diferencias.txt"; then
  echo "SIN DIFERENCIAS: $TABLAS tablas y $FILAS filas quedaron iguales."
else
  echo "HAY DIFERENCIAS (tabla|filas|md5; < antes, > después):"
  cat "$TRABAJO/diferencias.txt"
  exit 1
fi
