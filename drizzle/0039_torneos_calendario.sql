ALTER TABLE "torneo_partidos" ADD COLUMN "llave" smallint;--> statement-breakpoint
ALTER TABLE "torneo_partidos" ADD COLUMN "vuelta" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "torneo_partidos" ADD COLUMN "etiqueta_local" text;--> statement-breakpoint
ALTER TABLE "torneo_partidos" ADD COLUMN "etiqueta_visitante" text;