CREATE TYPE "public"."estado_cuenta_academia" AS ENUM('gracia', 'al_dia', 'vencida', 'solo_lectura', 'exenta');--> statement-breakpoint
CREATE TYPE "public"."estado_factura" AS ENUM('pendiente', 'pagada', 'anulada');--> statement-breakpoint
CREATE TYPE "public"."medio_pago" AS ENUM('manual', 'wompi');--> statement-breakpoint
CREATE TABLE "cuentas_academia" (
	"academia_id" uuid PRIMARY KEY NOT NULL,
	"estado" "estado_cuenta_academia" NOT NULL,
	"gracia_hasta" date,
	"precio_por_nino" integer,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "facturas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"academia_id" uuid NOT NULL,
	"anio" smallint NOT NULL,
	"mes" smallint NOT NULL,
	"cantidad_ninos" integer NOT NULL,
	"precio_unitario" integer NOT NULL,
	"total" integer NOT NULL,
	"vence_en" date NOT NULL,
	"estado" "estado_factura" DEFAULT 'pendiente' NOT NULL,
	"pagada_en" timestamp with time zone,
	"ultimo_recordatorio_en" date,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "facturas_academia_periodo_key" UNIQUE("academia_id","anio","mes"),
	CONSTRAINT "facturas_mes_check" CHECK ("facturas"."mes" between 1 and 12),
	CONSTRAINT "facturas_total_check" CHECK ("facturas"."total" = "facturas"."cantidad_ninos" * "facturas"."precio_unitario"),
	CONSTRAINT "facturas_valores_check" CHECK ("facturas"."cantidad_ninos" >= 0 and "facturas"."precio_unitario" >= 0)
);
--> statement-breakpoint
CREATE TABLE "facturas_detalle" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"factura_id" uuid NOT NULL,
	"persona_id" uuid NOT NULL,
	"nombre" text NOT NULL,
	"dias_activos" smallint NOT NULL,
	CONSTRAINT "facturas_detalle_persona_key" UNIQUE("factura_id","persona_id"),
	CONSTRAINT "facturas_detalle_dias_check" CHECK ("facturas_detalle"."dias_activos" between 1 and 31)
);
--> statement-breakpoint
CREATE TABLE "pagos_yako" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"factura_id" uuid NOT NULL,
	"monto" integer NOT NULL,
	"medio" "medio_pago" NOT NULL,
	"referencia" text NOT NULL,
	"registrado_por" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pagos_yako_referencia_unique" UNIQUE("referencia"),
	CONSTRAINT "pagos_yako_monto_check" CHECK ("pagos_yako"."monto" > 0)
);
--> statement-breakpoint
CREATE TABLE "parametros_facturacion" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"precio_por_nino" integer NOT NULL,
	"dias_gracia" smallint NOT NULL,
	"dia_vencimiento" smallint NOT NULL,
	"dia_solo_lectura" smallint NOT NULL,
	"instrucciones_pago" text,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "parametros_facturacion_una_fila" CHECK ("parametros_facturacion"."id" = 1),
	CONSTRAINT "parametros_facturacion_valores_check" CHECK ("parametros_facturacion"."precio_por_nino" >= 0 and "parametros_facturacion"."dias_gracia" >= 1),
	CONSTRAINT "parametros_facturacion_dias_check" CHECK ("parametros_facturacion"."dia_vencimiento" between 1 and 28 and "parametros_facturacion"."dia_solo_lectura" between "parametros_facturacion"."dia_vencimiento" and 28)
);
--> statement-breakpoint
ALTER TABLE "cuentas_academia" ADD CONSTRAINT "cuentas_academia_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facturas" ADD CONSTRAINT "facturas_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facturas_detalle" ADD CONSTRAINT "facturas_detalle_factura_id_facturas_id_fk" FOREIGN KEY ("factura_id") REFERENCES "public"."facturas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facturas_detalle" ADD CONSTRAINT "facturas_detalle_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pagos_yako" ADD CONSTRAINT "pagos_yako_factura_id_facturas_id_fk" FOREIGN KEY ("factura_id") REFERENCES "public"."facturas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pagos_yako" ADD CONSTRAINT "pagos_yako_registrado_por_usuarios_id_fk" FOREIGN KEY ("registrado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_facturas_estado" ON "facturas" USING btree ("estado","vence_en");--> statement-breakpoint
CREATE INDEX "idx_facturas_academia_estado" ON "facturas" USING btree ("academia_id","estado");--> statement-breakpoint
CREATE INDEX "idx_facturas_detalle_persona" ON "facturas_detalle" USING btree ("persona_id");--> statement-breakpoint
CREATE INDEX "idx_pagos_yako_factura" ON "pagos_yako" USING btree ("factura_id");--> statement-breakpoint
-- ============================================================
-- Llenado de datos. REGLA (docs/yako-saas-plan.md, sección 0): solo se
-- crean filas nuevas; ninguna academia ni ningún dato existente cambia.
-- ============================================================

-- Valores iniciales del modelo de precios (por validar con academias):
-- $5.000 por niño al mes, 30 días de gracia, vence el 5, solo lectura el 10.
insert into parametros_facturacion (id, precio_por_nino, dias_gracia, dia_vencimiento, dia_solo_lectura)
values (1, 5000, 30, 5, 10)
on conflict (id) do nothing;
--> statement-breakpoint
-- Toda academia que ya existe (la del prototipo y las de prueba) queda
-- exenta: nunca se factura ni pasa a solo lectura. Las nuevas entran en gracia.
insert into cuentas_academia (academia_id, estado)
select id, 'exenta' from academias
on conflict (academia_id) do nothing;
--> statement-breakpoint
-- Coherente con C10: RLS activo sin policies, solo el backend las ve.
ALTER TABLE "parametros_facturacion" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "cuentas_academia" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "facturas" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "facturas_detalle" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "pagos_yako" ENABLE ROW LEVEL SECURITY;
