CREATE TYPE "public"."accion_estado_persona" AS ENUM('activar', 'programar_inactivacion', 'cancelar_inactivacion', 'inactivar', 'archivar');--> statement-breakpoint
CREATE TYPE "public"."estado_persona" AS ENUM('activo', 'inactivo', 'archivado');--> statement-breakpoint
CREATE TABLE "personas_periodos_activos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"persona_id" uuid NOT NULL,
	"desde" date NOT NULL,
	"hasta" date,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "personas_periodos_rango_check" CHECK ("personas_periodos_activos"."hasta" is null or "personas_periodos_activos"."hasta" >= "personas_periodos_activos"."desde")
);
--> statement-breakpoint
CREATE TABLE "personas_cambios_estado" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"persona_id" uuid NOT NULL,
	"accion" "accion_estado_persona" NOT NULL,
	"efectivo_en" date NOT NULL,
	"usuario_id" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "personas" ADD COLUMN "academia_id" uuid;--> statement-breakpoint
ALTER TABLE "personas" ADD COLUMN "estado" "estado_persona" DEFAULT 'activo' NOT NULL;--> statement-breakpoint
ALTER TABLE "personas" ADD COLUMN "inactivacion_programada_para" date;--> statement-breakpoint
ALTER TABLE "personas_periodos_activos" ADD CONSTRAINT "personas_periodos_activos_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personas_cambios_estado" ADD CONSTRAINT "personas_cambios_estado_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personas_cambios_estado" ADD CONSTRAINT "personas_cambios_estado_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_personas_periodos_persona" ON "personas_periodos_activos" USING btree ("persona_id","desde");--> statement-breakpoint
CREATE UNIQUE INDEX "personas_periodos_un_abierto" ON "personas_periodos_activos" USING btree ("persona_id") WHERE hasta is null;--> statement-breakpoint
CREATE INDEX "idx_personas_cambios_persona" ON "personas_cambios_estado" USING btree ("persona_id","creado_en");--> statement-breakpoint
ALTER TABLE "personas" ADD CONSTRAINT "personas_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_personas_academia" ON "personas" USING btree ("academia_id","estado");--> statement-breakpoint
-- ============================================================
-- Llenado de datos. REGLA (docs/yako-saas-plan.md, sección 0): no se borra
-- ni se cambia ningún valor ya cargado. Esto solo llena columnas que esta
-- misma migración agregó, y `jugadores.persona_id` donde estaba en null, y
-- crea filas nuevas. Nombres, dorsales, `jugadores.activo`, partidos y
-- eventos quedan exactamente igual.
-- ============================================================

-- 1. Personas que ya existían (vinculadas entre equipos): su academia sale
--    del equipo de cualquiera de sus fichas.
update personas p
set academia_id = e.academia_id
from jugadores j
join equipos e on e.id = j.equipo_id
where j.persona_id = p.id
  and p.academia_id is null;
--> statement-breakpoint
-- 2. Cada jugador sin persona recibe la suya, en la academia de su equipo.
--    Una persona por ficha: no se fusiona a nadie por nombre, así que ningún
--    total entre equipos cambia (`totalesPorPersona` solo suma con 2+ fichas).
do $$
declare
  j record;
  nueva uuid;
begin
  for j in
    select ju.id, ju.nombre, ju.creado_en, e.academia_id
    from jugadores ju
    join equipos e on e.id = ju.equipo_id
    where ju.persona_id is null
    order by ju.creado_en, ju.id
  loop
    insert into personas (nombre, academia_id, creado_en)
    values (j.nombre, j.academia_id, j.creado_en)
    returning id into nueva;

    update jugadores set persona_id = nueva where id = j.id and persona_id is null;
  end loop;
end $$;
--> statement-breakpoint
-- 3. Estado: activa si alguna de sus fichas está activa en su equipo. Las que
--    ya estaban dadas de baja en todos sus equipos quedan inactivas (hoy ya
--    no se ven, así que nada cambia para el usuario).
update personas p
set estado = 'inactivo'
where not exists (
  select 1 from jugadores j where j.persona_id = p.id and j.activo
);
--> statement-breakpoint
-- 4. Período activo abierto desde el alta más antigua de sus fichas, y su
--    registro en la auditoría (hecho por el sistema: usuario_id null).
insert into personas_periodos_activos (persona_id, desde)
select p.id, min((j.creado_en at time zone 'America/Bogota')::date)
from personas p
join jugadores j on j.persona_id = p.id
where p.estado = 'activo'
group by p.id;
--> statement-breakpoint
insert into personas_cambios_estado (persona_id, accion, efectivo_en)
select persona_id, 'activar', desde from personas_periodos_activos;
--> statement-breakpoint
-- Coherente con C10: RLS activo sin policies, solo el backend las ve.
ALTER TABLE "personas_periodos_activos" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "personas_cambios_estado" ENABLE ROW LEVEL SECURITY;
