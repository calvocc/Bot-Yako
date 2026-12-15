CREATE TABLE "alertas_cambios_estado" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"academia_id" uuid NOT NULL,
	"fecha" date NOT NULL,
	"cantidad_ninos" integer NOT NULL,
	"total_cambios" integer NOT NULL,
	"detalle" jsonb NOT NULL,
	"notificada" boolean DEFAULT false NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "alertas_cambios_academia_fecha_key" UNIQUE("academia_id","fecha"),
	CONSTRAINT "alertas_cambios_estado_valores_check" CHECK ("alertas_cambios_estado"."cantidad_ninos" >= 1 and "alertas_cambios_estado"."total_cambios" >= 1)
);
--> statement-breakpoint
ALTER TABLE "personas" ADD COLUMN "fecha_nacimiento" date;--> statement-breakpoint
ALTER TABLE "personas" ADD COLUMN "fusionada_en" uuid;--> statement-breakpoint
ALTER TABLE "alertas_cambios_estado" ADD CONSTRAINT "alertas_cambios_estado_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_alertas_cambios_academia_fecha" ON "alertas_cambios_estado" USING btree ("academia_id","fecha" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "personas" ADD CONSTRAINT "personas_fusionada_en_personas_id_fk" FOREIGN KEY ("fusionada_en") REFERENCES "public"."personas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_personas_fusionada_en" ON "personas" USING btree ("fusionada_en") WHERE fusionada_en is not null;--> statement-breakpoint
ALTER TABLE "personas" ADD CONSTRAINT "personas_fusionada_distinta_check" CHECK ("personas"."fusionada_en" is null or "personas"."fusionada_en" <> "personas"."id");--> statement-breakpoint
-- Relleno aditivo (sección 0 de docs/yako-saas-plan.md): completa la columna
-- nueva `personas.fecha_nacimiento` desde las fichas que ya tenían fecha
-- cargada, sin modificar ningún dato existente.
UPDATE "personas" p
SET "fecha_nacimiento" = f.fecha
FROM (
  SELECT "persona_id", min("fecha_nacimiento") AS fecha
  FROM "jugadores"
  WHERE "persona_id" IS NOT NULL AND "fecha_nacimiento" IS NOT NULL
  GROUP BY "persona_id"
) f
WHERE f."persona_id" = p."id" AND p."fecha_nacimiento" IS NULL;--> statement-breakpoint
-- Coherente con C10: RLS activo sin policies, solo el backend accede.
ALTER TABLE "alertas_cambios_estado" ENABLE ROW LEVEL SECURITY;
