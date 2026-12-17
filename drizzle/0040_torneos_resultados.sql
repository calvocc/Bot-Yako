ALTER TABLE "torneo_partidos" ADD COLUMN "fuente_oficial" "fuente_planilla_torneo";--> statement-breakpoint
ALTER TABLE "torneo_partidos" ADD COLUMN "eventos_oficiales" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "torneo_partidos" ADD COLUMN "reclamo_motivo" text;--> statement-breakpoint
ALTER TABLE "torneo_partidos" ADD COLUMN "reclamo_por" uuid;--> statement-breakpoint
ALTER TABLE "torneo_partidos" ADD COLUMN "reclamo_inscripcion_id" uuid;--> statement-breakpoint
ALTER TABLE "torneo_partidos" ADD COLUMN "reclamo_en" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "torneo_partidos" ADD CONSTRAINT "torneo_partidos_reclamo_por_usuarios_id_fk" FOREIGN KEY ("reclamo_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_partidos" ADD CONSTRAINT "torneo_partidos_reclamo_inscripcion_id_torneo_inscripciones_id_fk" FOREIGN KEY ("reclamo_inscripcion_id") REFERENCES "public"."torneo_inscripciones"("id") ON DELETE set null ON UPDATE no action;