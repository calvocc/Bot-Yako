CREATE TYPE "public"."tipo_comunicado" AS ENUM('cambio', 'cancelado', 'citacion', 'aplazado', 'reunion', 'receso', 'documento', 'torneo', 'entrega');--> statement-breakpoint
ALTER TABLE "comunicados" ADD COLUMN "tipo" "tipo_comunicado";--> statement-breakpoint
ALTER TABLE "comunicados" ADD COLUMN "datos" jsonb;--> statement-breakpoint
ALTER TABLE "comunicados" ADD COLUMN "notificados" integer;