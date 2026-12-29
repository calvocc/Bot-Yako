ALTER TABLE "facturas" DROP CONSTRAINT "facturas_total_check";--> statement-breakpoint
ALTER TABLE "configuracion_cobros" ADD COLUMN "valor_yako_familia" integer;--> statement-breakpoint
ALTER TABLE "facturas" ADD CONSTRAINT "facturas_total_check" CHECK ("facturas"."total" >= 0);