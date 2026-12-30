ALTER TABLE "equipos" ADD COLUMN "archivado_en" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "jugadores" ADD COLUMN "fuera_por_archivo" boolean DEFAULT false NOT NULL;