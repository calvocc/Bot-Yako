ALTER TYPE "public"."tipo_aviso" ADD VALUE 'registrar';--> statement-breakpoint
ALTER TYPE "public"."tipo_aviso_staff" ADD VALUE 'colaborador_no_puede';--> statement-breakpoint
CREATE TABLE "partido_colaboradores" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"equipo_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"partido_id" uuid,
	"temporada" smallint NOT NULL,
	"escogido_por" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"no_puede_en" timestamp with time zone,
	"retirado_en" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "avisos" DROP CONSTRAINT "avisos_partido_check";--> statement-breakpoint
ALTER TABLE "avisos" DROP CONSTRAINT "avisos_ventana_check";--> statement-breakpoint
ALTER TABLE "partido_colaboradores" ADD CONSTRAINT "partido_colaboradores_equipo_id_equipos_id_fk" FOREIGN KEY ("equipo_id") REFERENCES "public"."equipos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partido_colaboradores" ADD CONSTRAINT "partido_colaboradores_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partido_colaboradores" ADD CONSTRAINT "partido_colaboradores_partido_id_partidos_id_fk" FOREIGN KEY ("partido_id") REFERENCES "public"."partidos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partido_colaboradores" ADD CONSTRAINT "partido_colaboradores_escogido_por_usuarios_id_fk" FOREIGN KEY ("escogido_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_partido_colaboradores_partido" ON "partido_colaboradores" USING btree ("partido_id","usuario_id") WHERE "partido_colaboradores"."partido_id" is not null and "partido_colaboradores"."retirado_en" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_partido_colaboradores_temporada" ON "partido_colaboradores" USING btree ("equipo_id","usuario_id","temporada") WHERE "partido_colaboradores"."partido_id" is null and "partido_colaboradores"."retirado_en" is null;--> statement-breakpoint
CREATE INDEX "idx_partido_colaboradores_equipo" ON "partido_colaboradores" USING btree ("equipo_id","temporada");--> statement-breakpoint
CREATE INDEX "idx_partido_colaboradores_usuario" ON "partido_colaboradores" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "idx_partido_colaboradores_escogido_por" ON "partido_colaboradores" USING btree ("escogido_por");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_aviso_registrar_partido" ON "avisos" USING btree ("usuario_id","partido_id") WHERE tipo not in ('partido', 'fotos', 'reacciones') and partido_id is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_aviso_registrar_temporada" ON "avisos" USING btree ("usuario_id","equipo_id") WHERE partido_id is null and equipo_id is not null;--> statement-breakpoint
ALTER TABLE "avisos" ADD CONSTRAINT "avisos_partido_check" CHECK (case "avisos"."tipo"::text when 'reacciones' then num_nonnulls("avisos"."partido_id", "avisos"."equipo_id") = 0 when 'registrar' then "avisos"."equipo_id" is not null else num_nonnulls("avisos"."partido_id", "avisos"."equipo_id") = 2 end);--> statement-breakpoint
ALTER TABLE "avisos" ADD CONSTRAINT "avisos_ventana_check" CHECK (num_nonnulls("avisos"."desde", "avisos"."hasta") = case when "avisos"."tipo"::text in ('partido', 'registrar') then 0 else 2 end);--> statement-breakpoint
ALTER TABLE "partido_colaboradores" ENABLE ROW LEVEL SECURITY;
