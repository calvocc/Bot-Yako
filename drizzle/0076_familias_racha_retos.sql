CREATE TABLE "racha_config" (
	"persona_id" uuid PRIMARY KEY NOT NULL,
	"dias_entreno" smallint[] DEFAULT '{1,3,5}'::smallint[] NOT NULL,
	"rango_edad" text,
	"pausada_desde" date,
	"pausada_motivo" text,
	"actualizado_por" uuid,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "racha_config_dias_descanso_check" CHECK (cardinality("racha_config"."dias_entreno") <= 6),
	CONSTRAINT "racha_config_rango_edad_check" CHECK ("racha_config"."rango_edad" is null or "racha_config"."rango_edad" in ('6_8', '9_11', '12_14', '15_mas'))
);
--> statement-breakpoint
ALTER TABLE "racha_config" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "racha_dias" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"persona_id" uuid NOT NULL,
	"fecha" date NOT NULL,
	"marca" text NOT NULL,
	"origen" text DEFAULT 'familia' NOT NULL,
	"marcado_por" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "racha_dias_persona_fecha_key" UNIQUE("persona_id","fecha"),
	CONSTRAINT "racha_dias_marca_check" CHECK ("racha_dias"."marca" in ('entrene', 'jugue', 'descanse', 'reto', 'comodin')),
	CONSTRAINT "racha_dias_origen_check" CHECK ("racha_dias"."origen" in ('familia', 'jugador'))
);
--> statement-breakpoint
ALTER TABLE "racha_dias" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "retos_cumplidos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"persona_id" uuid NOT NULL,
	"reto_id" uuid NOT NULL,
	"semana" date NOT NULL,
	"fecha" date NOT NULL,
	"es_de_la_semana" boolean DEFAULT false NOT NULL,
	"cuenta_en_ranking" boolean DEFAULT false NOT NULL,
	"puntos_ganados" integer DEFAULT 0 NOT NULL,
	"marcado_por" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "retos_cumplidos_persona_semana_reto_key" UNIQUE("persona_id","semana","reto_id"),
	CONSTRAINT "retos_cumplidos_puntos_check" CHECK ("retos_cumplidos"."puntos_ganados" between 0 and 500)
);
--> statement-breakpoint
ALTER TABLE "retos_cumplidos" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "retos_catalogo" DROP CONSTRAINT "retos_catalogo_edad_check";--> statement-breakpoint
ALTER TABLE "retos_catalogo" ADD COLUMN "nivel_impacto" text DEFAULT 'bajo' NOT NULL;--> statement-breakpoint
ALTER TABLE "retos_catalogo" ADD COLUMN "tipo_superficie" text DEFAULT 'cualquiera' NOT NULL;--> statement-breakpoint
ALTER TABLE "retos_catalogo" ADD COLUMN "nivel_dificultad" text DEFAULT 'basico' NOT NULL;--> statement-breakpoint
ALTER TABLE "retos_catalogo" ADD COLUMN "material" text;--> statement-breakpoint
ALTER TABLE "racha_config" ADD CONSTRAINT "racha_config_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "racha_config" ADD CONSTRAINT "racha_config_actualizado_por_usuarios_id_fk" FOREIGN KEY ("actualizado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "racha_dias" ADD CONSTRAINT "racha_dias_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "racha_dias" ADD CONSTRAINT "racha_dias_marcado_por_usuarios_id_fk" FOREIGN KEY ("marcado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retos_cumplidos" ADD CONSTRAINT "retos_cumplidos_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retos_cumplidos" ADD CONSTRAINT "retos_cumplidos_reto_id_retos_catalogo_id_fk" FOREIGN KEY ("reto_id") REFERENCES "public"."retos_catalogo"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retos_cumplidos" ADD CONSTRAINT "retos_cumplidos_marcado_por_usuarios_id_fk" FOREIGN KEY ("marcado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_racha_dias_persona_fecha" ON "racha_dias" USING btree ("persona_id","fecha" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_retos_cumplidos_persona_fecha" ON "retos_cumplidos" USING btree ("persona_id","fecha" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "retos_catalogo" ADD CONSTRAINT "retos_catalogo_impacto_check" CHECK ("retos_catalogo"."nivel_impacto" in ('bajo', 'medio', 'alto'));--> statement-breakpoint
ALTER TABLE "retos_catalogo" ADD CONSTRAINT "retos_catalogo_superficie_check" CHECK ("retos_catalogo"."tipo_superficie" in ('cualquiera', 'pared', 'blanda'));--> statement-breakpoint
ALTER TABLE "retos_catalogo" ADD CONSTRAINT "retos_catalogo_dificultad_check" CHECK ("retos_catalogo"."nivel_dificultad" in ('basico', 'intermedio', 'avanzado'));--> statement-breakpoint
ALTER TABLE "retos_catalogo" ADD CONSTRAINT "retos_catalogo_edad_check" CHECK ("retos_catalogo"."edad" in ('todas', '6_8', '9_11', '12_14', '15_mas', '6_11', '12_17'));

--> statement-breakpoint
INSERT INTO "insignias_catalogo" ("clave", "nombre", "icono", "categoria", "posiciones", "metrica", "cantidad", "ventana", "puntos", "sorpresa", "del_sistema")
VALUES
  ('racha_7', 'Una semana', 'rayo', 'racha', '{}'::text[], 'dias_racha', 7, 'temporada', 0, false, true),
  ('racha_30', 'Un mes', 'rayo', 'racha', '{}'::text[], 'dias_racha', 30, 'temporada', 0, false, true),
  ('racha_100', '100 días', 'corona', 'racha', '{}'::text[], 'dias_racha', 100, 'temporada', 0, false, true),
  ('racha_365', 'Un año', 'corona', 'racha', '{}'::text[], 'dias_racha', 365, 'temporada', 0, false, true)
ON CONFLICT ("clave") DO NOTHING;
