CREATE TYPE "public"."concepto_cobro" AS ENUM('mensualidad', 'matricula', 'uniforme', 'torneo', 'viaje', 'otro');--> statement-breakpoint
CREATE TYPE "public"."estado_cuenta_cobro" AS ENUM('pendiente', 'pagada', 'anulada');--> statement-breakpoint
CREATE TYPE "public"."medio_pago_familia" AS ENUM('efectivo', 'transferencia', 'otro', 'wompi');--> statement-breakpoint
CREATE TYPE "public"."modalidad_pago" AS ENUM('pronto_pago', 'en_fecha', 'tardio');--> statement-breakpoint
CREATE TYPE "public"."tipo_descuento_nino" AS ENUM('beca', 'porcentaje', 'valor_fijo');--> statement-breakpoint
CREATE TABLE "configuracion_cobros" (
	"academia_id" uuid PRIMARY KEY NOT NULL,
	"valor_mensualidad" integer,
	"dia_vencimiento" smallint DEFAULT 10 NOT NULL,
	"pronto_pago_porcentaje" smallint,
	"pronto_pago_hasta_dia" smallint,
	"instrucciones_pago" text,
	"cobros_desde" date,
	"actualizado_por" uuid,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "configuracion_cobros_valores_check" CHECK (("configuracion_cobros"."valor_mensualidad" is null or "configuracion_cobros"."valor_mensualidad" >= 0) and "configuracion_cobros"."dia_vencimiento" between 1 and 28),
	CONSTRAINT "configuracion_cobros_pronto_pago_check" CHECK (("configuracion_cobros"."pronto_pago_porcentaje" is null and "configuracion_cobros"."pronto_pago_hasta_dia" is null) or ("configuracion_cobros"."pronto_pago_porcentaje" between 1 and 50 and "configuracion_cobros"."pronto_pago_hasta_dia" between 1 and "configuracion_cobros"."dia_vencimiento"))
);
--> statement-breakpoint
CREATE TABLE "cuentas_cobro" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"academia_id" uuid NOT NULL,
	"persona_id" uuid NOT NULL,
	"concepto" "concepto_cobro" NOT NULL,
	"anio" smallint NOT NULL,
	"mes" smallint NOT NULL,
	"descripcion" text,
	"valor_base" integer NOT NULL,
	"descuento_nino" integer DEFAULT 0 NOT NULL,
	"valor" integer NOT NULL,
	"pronto_pago_porcentaje" smallint,
	"pronto_pago_hasta" date,
	"valor_pronto_pago" integer,
	"vence_en" date NOT NULL,
	"estado" "estado_cuenta_cobro" DEFAULT 'pendiente' NOT NULL,
	"pagado" integer DEFAULT 0 NOT NULL,
	"modalidad" "modalidad_pago",
	"descuento_aplicado" integer DEFAULT 0 NOT NULL,
	"pagada_en" date,
	"anulada_por" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cuentas_cobro_mes_check" CHECK ("cuentas_cobro"."mes" between 1 and 12),
	CONSTRAINT "cuentas_cobro_valores_check" CHECK ("cuentas_cobro"."valor_base" >= 0 and "cuentas_cobro"."descuento_nino" >= 0 and "cuentas_cobro"."valor" = "cuentas_cobro"."valor_base" - "cuentas_cobro"."descuento_nino" and "cuentas_cobro"."valor" > 0 and "cuentas_cobro"."pagado" >= 0 and "cuentas_cobro"."descuento_aplicado" >= 0),
	CONSTRAINT "cuentas_cobro_pronto_pago_check" CHECK (("cuentas_cobro"."pronto_pago_porcentaje" is null and "cuentas_cobro"."pronto_pago_hasta" is null and "cuentas_cobro"."valor_pronto_pago" is null) or ("cuentas_cobro"."pronto_pago_porcentaje" between 1 and 50 and "cuentas_cobro"."pronto_pago_hasta" is not null and "cuentas_cobro"."valor_pronto_pago" between 1 and "cuentas_cobro"."valor"))
);
--> statement-breakpoint
CREATE TABLE "descuentos_nino" (
	"persona_id" uuid PRIMARY KEY NOT NULL,
	"tipo" "tipo_descuento_nino" NOT NULL,
	"valor" integer,
	"motivo" text,
	"actualizado_por" uuid,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "descuentos_nino_valor_check" CHECK (("descuentos_nino"."tipo" = 'beca' and "descuentos_nino"."valor" is null) or ("descuentos_nino"."tipo" = 'porcentaje' and "descuentos_nino"."valor" between 1 and 99) or ("descuentos_nino"."tipo" = 'valor_fijo' and "descuentos_nino"."valor" >= 0))
);
--> statement-breakpoint
CREATE TABLE "mensualidades_equipo" (
	"equipo_id" uuid PRIMARY KEY NOT NULL,
	"valor" integer NOT NULL,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mensualidades_equipo_valor_check" CHECK ("mensualidades_equipo"."valor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "pagos_cobro" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cuenta_id" uuid NOT NULL,
	"monto" integer NOT NULL,
	"fecha" date NOT NULL,
	"medio" "medio_pago_familia" NOT NULL,
	"referencia" text,
	"registrado_por" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pagos_cobro_monto_check" CHECK ("pagos_cobro"."monto" > 0)
);
--> statement-breakpoint
ALTER TABLE "configuracion_cobros" ADD CONSTRAINT "configuracion_cobros_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "configuracion_cobros" ADD CONSTRAINT "configuracion_cobros_actualizado_por_usuarios_id_fk" FOREIGN KEY ("actualizado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cuentas_cobro" ADD CONSTRAINT "cuentas_cobro_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cuentas_cobro" ADD CONSTRAINT "cuentas_cobro_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cuentas_cobro" ADD CONSTRAINT "cuentas_cobro_anulada_por_usuarios_id_fk" FOREIGN KEY ("anulada_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "descuentos_nino" ADD CONSTRAINT "descuentos_nino_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "descuentos_nino" ADD CONSTRAINT "descuentos_nino_actualizado_por_usuarios_id_fk" FOREIGN KEY ("actualizado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mensualidades_equipo" ADD CONSTRAINT "mensualidades_equipo_equipo_id_equipos_id_fk" FOREIGN KEY ("equipo_id") REFERENCES "public"."equipos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pagos_cobro" ADD CONSTRAINT "pagos_cobro_cuenta_id_cuentas_cobro_id_fk" FOREIGN KEY ("cuenta_id") REFERENCES "public"."cuentas_cobro"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pagos_cobro" ADD CONSTRAINT "pagos_cobro_registrado_por_usuarios_id_fk" FOREIGN KEY ("registrado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cuentas_cobro_mensualidad_key" ON "cuentas_cobro" USING btree ("persona_id","anio","mes") WHERE concepto = 'mensualidad';--> statement-breakpoint
CREATE INDEX "idx_cuentas_cobro_academia_estado" ON "cuentas_cobro" USING btree ("academia_id","estado");--> statement-breakpoint
CREATE INDEX "idx_cuentas_cobro_persona" ON "cuentas_cobro" USING btree ("persona_id");--> statement-breakpoint
CREATE INDEX "idx_cuentas_cobro_academia_periodo" ON "cuentas_cobro" USING btree ("academia_id","anio","mes");--> statement-breakpoint
CREATE INDEX "idx_pagos_cobro_cuenta" ON "pagos_cobro" USING btree ("cuenta_id");--> statement-breakpoint
-- Escrito a mano: RLS activo sin policies, como las demás tablas (el bot
-- entra con el rol dueño; nadie más lee estas tablas por la API de Supabase).
-- Sin carga de datos: ninguna academia cobra hasta configurar /cobros.
ALTER TABLE "configuracion_cobros" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "mensualidades_equipo" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "descuentos_nino" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "cuentas_cobro" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "pagos_cobro" ENABLE ROW LEVEL SECURITY;
