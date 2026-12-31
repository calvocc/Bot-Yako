-- Huella de los datos de producción: filas y md5 por tabla de `public`.
-- Solo lee. No devuelve ningún dato personal: solo conteos y hashes.
--
-- Se corre en la terminal de yako-db (Dokploy) antes y después de un despliegue con
-- migración. Si las tablas de datos reales (partidos, eventos, jugadores,
-- personas...) dan el mismo `filas` y `md5`, ninguna fila existente cambió.
-- Tablas que se mueven solas con el uso normal (sesiones, intentos_ingreso,
-- retos_passkey, consultas_ia) pueden diferir sin que sea un problema.
--
-- El hash ignora las columnas que agrega 0038_torneos (`torneo_partido_id`,
-- `equipo_rival_id` en partidos) para que la comparación sea justa. Si una
-- migración futura agrega columnas a tablas existentes, se suman a la lista.
create temp table if not exists _huella(tabla text, filas bigint, md5 text);
truncate _huella;
do $$
declare t record; n bigint; h text;
begin
  for t in select table_name from information_schema.tables
           where table_schema = 'public' and table_type = 'BASE TABLE'
           order by 1 loop
    execute format($q$
      select count(*),
             coalesce(md5(string_agg(f, '' order by f)), '-')
      from (select md5((to_jsonb(x) - '{torneo_partido_id,equipo_rival_id}'::text[])::text) f
            from public.%I x) s
    $q$, t.table_name) into n, h;
    insert into _huella values (t.table_name, n, h);
  end loop;
end $$;
select tabla, filas, md5 from _huella where filas > 0 order by tabla;
