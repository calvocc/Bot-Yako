ALTER TABLE "cuentas_cobro" DROP CONSTRAINT "cuentas_cobro_valores_check";--> statement-breakpoint
ALTER TABLE "configuracion_cobros" ADD COLUMN "sumar_valor_yako" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "configuracion_cobros" ADD COLUMN "ultimo_comprobante" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "cuentas_cobro" ADD COLUMN "valor_yako" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "pagos_cobro" ADD COLUMN "numero" integer;--> statement-breakpoint
ALTER TABLE "configuracion_cobros" ADD CONSTRAINT "configuracion_cobros_ultimo_comprobante_check" CHECK ("configuracion_cobros"."ultimo_comprobante" >= 0);--> statement-breakpoint
ALTER TABLE "cuentas_cobro" ADD CONSTRAINT "cuentas_cobro_valor_yako_check" CHECK ("cuentas_cobro"."valor_yako" = 0 or "cuentas_cobro"."concepto" = 'mensualidad');--> statement-breakpoint
ALTER TABLE "cuentas_cobro" ADD CONSTRAINT "cuentas_cobro_valores_check" CHECK ("cuentas_cobro"."valor_base" >= 0 and "cuentas_cobro"."descuento_nino" >= 0 and "cuentas_cobro"."valor_yako" >= 0 and "cuentas_cobro"."valor" = "cuentas_cobro"."valor_base" - "cuentas_cobro"."descuento_nino" + "cuentas_cobro"."valor_yako" and "cuentas_cobro"."valor" > 0 and "cuentas_cobro"."pagado" >= 0 and "cuentas_cobro"."descuento_aplicado" >= 0);--> statement-breakpoint
ALTER TABLE "pagos_cobro" ADD CONSTRAINT "pagos_cobro_numero_check" CHECK ("pagos_cobro"."numero" is null or "pagos_cobro"."numero" > 0);--> statement-breakpoint
-- Relleno de las columnas nuevas (no cambia ningún valor existente): los
-- pagos ya registrados reciben su número de comprobante, consecutivo por
-- academia en el orden en que se anotaron, y el contador de cada academia
-- queda en el último usado.
UPDATE "pagos_cobro" p SET "numero" = n.rn
FROM (
  SELECT p2.id, row_number() OVER (PARTITION BY c.academia_id ORDER BY p2.creado_en, p2.id) AS rn
  FROM "pagos_cobro" p2 JOIN "cuentas_cobro" c ON c.id = p2.cuenta_id
) n
WHERE n.id = p.id AND p."numero" IS NULL;--> statement-breakpoint
INSERT INTO "configuracion_cobros" ("academia_id", "ultimo_comprobante")
SELECT c.academia_id, count(*)::int
FROM "pagos_cobro" p JOIN "cuentas_cobro" c ON c.id = p.cuenta_id
GROUP BY c.academia_id
ON CONFLICT ("academia_id") DO UPDATE SET "ultimo_comprobante" = excluded."ultimo_comprobante";
