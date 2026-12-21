CREATE TYPE "public"."estado_liquidacion_personal" AS ENUM('borrador', 'aprobada', 'parcial', 'pagada', 'anulada');--> statement-breakpoint
CREATE TYPE "public"."medio_pago_personal" AS ENUM('efectivo', 'transferencia', 'nequi', 'daviplata', 'otro');--> statement-breakpoint
CREATE TYPE "public"."modalidad_pago_personal" AS ENUM('fijo', 'por_actividad', 'mixto');--> statement-breakpoint
CREATE TYPE "public"."periodicidad_pago_personal" AS ENUM('mensual', 'quincenal');--> statement-breakpoint
CREATE TYPE "public"."tipo_ajuste_liquidacion" AS ENUM('bono', 'descuento');--> statement-breakpoint
CREATE TABLE "personal_esquemas_pago" (
	"personal_id" uuid PRIMARY KEY NOT NULL,
	"academia_id" uuid NOT NULL,
	"modalidad" "modalidad_pago_personal" DEFAULT 'fijo' NOT NULL,
	"periodicidad" "periodicidad_pago_personal" DEFAULT 'mensual' NOT NULL,
	"valor_fijo" integer DEFAULT 0 NOT NULL,
	"valor_entrenamiento" integer DEFAULT 0 NOT NULL,
	"valor_partido" integer DEFAULT 0 NOT NULL,
	"datos_bancarios" text,
	"activo" boolean DEFAULT true NOT NULL,
	"actualizado_por" uuid,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "personal_esquemas_valores_check" CHECK ("personal_esquemas_pago"."valor_fijo" >= 0 and "personal_esquemas_pago"."valor_entrenamiento" >= 0 and "personal_esquemas_pago"."valor_partido" >= 0)
);
--> statement-breakpoint
CREATE TABLE "personal_liquidacion_ajustes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"liquidacion_id" uuid NOT NULL,
	"tipo" "tipo_ajuste_liquidacion" NOT NULL,
	"concepto" text NOT NULL,
	"valor" integer NOT NULL,
	"creado_por" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "personal_liq_ajustes_valor_check" CHECK ("personal_liquidacion_ajustes"."valor" > 0)
);
--> statement-breakpoint
CREATE TABLE "personal_liquidaciones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"academia_id" uuid NOT NULL,
	"personal_id" uuid,
	"personal_nombre" text NOT NULL,
	"personal_cargo" text,
	"anio" smallint NOT NULL,
	"mes" smallint NOT NULL,
	"periodo" smallint DEFAULT 0 NOT NULL,
	"fecha_inicio" date NOT NULL,
	"fecha_fin" date NOT NULL,
	"modalidad" "modalidad_pago_personal" NOT NULL,
	"valor_fijo" integer DEFAULT 0 NOT NULL,
	"valor_entrenamiento" integer DEFAULT 0 NOT NULL,
	"valor_partido" integer DEFAULT 0 NOT NULL,
	"entrenamientos_calculados" smallint DEFAULT 0 NOT NULL,
	"entrenamientos_liquidados" smallint DEFAULT 0 NOT NULL,
	"partidos_calculados" smallint DEFAULT 0 NOT NULL,
	"partidos_liquidados" smallint DEFAULT 0 NOT NULL,
	"subtotal_fijo" integer DEFAULT 0 NOT NULL,
	"subtotal_actividad" integer DEFAULT 0 NOT NULL,
	"total_bonos" integer DEFAULT 0 NOT NULL,
	"total_descuentos" integer DEFAULT 0 NOT NULL,
	"total_neto" integer DEFAULT 0 NOT NULL,
	"pagado" integer DEFAULT 0 NOT NULL,
	"estado" "estado_liquidacion_personal" DEFAULT 'borrador' NOT NULL,
	"observaciones" text,
	"aprobada_por" uuid,
	"aprobada_en" timestamp with time zone,
	"pagada_en" date,
	"anulada_por" uuid,
	"motivo_anulacion" text,
	"creado_por" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "personal_liq_periodo_check" CHECK ("personal_liquidaciones"."mes" between 1 and 12 and "personal_liquidaciones"."periodo" between 0 and 2),
	CONSTRAINT "personal_liq_montos_check" CHECK ("personal_liquidaciones"."valor_fijo" >= 0 and "personal_liquidaciones"."valor_entrenamiento" >= 0 and "personal_liquidaciones"."valor_partido" >= 0 and "personal_liquidaciones"."entrenamientos_calculados" >= 0 and "personal_liquidaciones"."entrenamientos_liquidados" >= 0 and "personal_liquidaciones"."partidos_calculados" >= 0 and "personal_liquidaciones"."partidos_liquidados" >= 0 and "personal_liquidaciones"."subtotal_fijo" >= 0 and "personal_liquidaciones"."subtotal_actividad" >= 0 and "personal_liquidaciones"."total_bonos" >= 0 and "personal_liquidaciones"."total_descuentos" >= 0 and "personal_liquidaciones"."total_neto" >= 0 and "personal_liquidaciones"."pagado" >= 0)
);
--> statement-breakpoint
CREATE TABLE "personal_pagos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"academia_id" uuid NOT NULL,
	"liquidacion_id" uuid NOT NULL,
	"numero" integer NOT NULL,
	"monto" integer NOT NULL,
	"fecha" date NOT NULL,
	"medio" "medio_pago_personal" NOT NULL,
	"referencia" text,
	"nota" text,
	"anulado" boolean DEFAULT false NOT NULL,
	"anulado_por" uuid,
	"anulado_en" timestamp with time zone,
	"motivo_anulacion" text,
	"creado_por" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "personal_pagos_monto_check" CHECK ("personal_pagos"."monto" > 0 and "personal_pagos"."numero" > 0)
);
--> statement-breakpoint
ALTER TABLE "personal_esquemas_pago" ADD CONSTRAINT "personal_esquemas_pago_personal_id_academia_personal_id_fk" FOREIGN KEY ("personal_id") REFERENCES "public"."academia_personal"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_esquemas_pago" ADD CONSTRAINT "personal_esquemas_pago_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_esquemas_pago" ADD CONSTRAINT "personal_esquemas_pago_actualizado_por_usuarios_id_fk" FOREIGN KEY ("actualizado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_liquidacion_ajustes" ADD CONSTRAINT "personal_liquidacion_ajustes_liquidacion_id_personal_liquidaciones_id_fk" FOREIGN KEY ("liquidacion_id") REFERENCES "public"."personal_liquidaciones"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_liquidacion_ajustes" ADD CONSTRAINT "personal_liquidacion_ajustes_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_liquidaciones" ADD CONSTRAINT "personal_liquidaciones_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_liquidaciones" ADD CONSTRAINT "personal_liquidaciones_personal_id_academia_personal_id_fk" FOREIGN KEY ("personal_id") REFERENCES "public"."academia_personal"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_liquidaciones" ADD CONSTRAINT "personal_liquidaciones_aprobada_por_usuarios_id_fk" FOREIGN KEY ("aprobada_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_liquidaciones" ADD CONSTRAINT "personal_liquidaciones_anulada_por_usuarios_id_fk" FOREIGN KEY ("anulada_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_liquidaciones" ADD CONSTRAINT "personal_liquidaciones_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_pagos" ADD CONSTRAINT "personal_pagos_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_pagos" ADD CONSTRAINT "personal_pagos_liquidacion_id_personal_liquidaciones_id_fk" FOREIGN KEY ("liquidacion_id") REFERENCES "public"."personal_liquidaciones"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_pagos" ADD CONSTRAINT "personal_pagos_anulado_por_usuarios_id_fk" FOREIGN KEY ("anulado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_pagos" ADD CONSTRAINT "personal_pagos_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_personal_esquemas_academia" ON "personal_esquemas_pago" USING btree ("academia_id","activo");--> statement-breakpoint
CREATE INDEX "idx_personal_liq_ajustes_liq" ON "personal_liquidacion_ajustes" USING btree ("liquidacion_id");--> statement-breakpoint
CREATE INDEX "idx_personal_liq_academia_periodo" ON "personal_liquidaciones" USING btree ("academia_id","anio","mes","periodo");--> statement-breakpoint
CREATE INDEX "idx_personal_liq_personal_estado" ON "personal_liquidaciones" USING btree ("personal_id","estado");--> statement-breakpoint
CREATE UNIQUE INDEX "personal_liq_activa_periodo_key" ON "personal_liquidaciones" USING btree ("academia_id","personal_id","anio","mes","periodo") WHERE "personal_liquidaciones"."estado" <> 'anulada' and "personal_liquidaciones"."personal_id" is not null;--> statement-breakpoint
CREATE INDEX "idx_personal_pagos_liquidacion" ON "personal_pagos" USING btree ("liquidacion_id","anulado");--> statement-breakpoint
CREATE INDEX "idx_personal_pagos_academia_fecha" ON "personal_pagos" USING btree ("academia_id","fecha");--> statement-breakpoint
CREATE UNIQUE INDEX "personal_pagos_academia_numero_key" ON "personal_pagos" USING btree ("academia_id","numero");--> statement-breakpoint
ALTER TABLE "personal_esquemas_pago" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "personal_liquidaciones" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "personal_liquidacion_ajustes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "personal_pagos" ENABLE ROW LEVEL SECURITY;