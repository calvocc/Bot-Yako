CREATE TYPE "public"."motivo_anulacion_cobro" AS ENUM('no_cobrar', 'reemitir');--> statement-breakpoint
CREATE TYPE "public"."tipo_recordatorio_cobro" AS ENUM('pronto_pago', 'vence', 'atraso_3', 'atraso_10', 'atraso_30');--> statement-breakpoint
CREATE TABLE "recordatorios_cobro" (
	"cuenta_id" uuid NOT NULL,
	"tipo" "tipo_recordatorio_cobro" NOT NULL,
	"enviado_en" date NOT NULL,
	CONSTRAINT "recordatorios_cobro_cuenta_id_tipo_pk" PRIMARY KEY("cuenta_id","tipo")
);
--> statement-breakpoint
DROP INDEX "cuentas_cobro_mensualidad_key";--> statement-breakpoint
ALTER TABLE "cuentas_cobro" ADD COLUMN "motivo_anulacion" "motivo_anulacion_cobro";--> statement-breakpoint
ALTER TABLE "cuentas_cobro" ADD COLUMN "reemplaza_a" uuid;--> statement-breakpoint
ALTER TABLE "cuentas_cobro" ADD COLUMN "creado_por" uuid;--> statement-breakpoint
ALTER TABLE "cuentas_cobro" ADD COLUMN "solicitud" uuid;--> statement-breakpoint
ALTER TABLE "recordatorios_cobro" ADD CONSTRAINT "recordatorios_cobro_cuenta_id_cuentas_cobro_id_fk" FOREIGN KEY ("cuenta_id") REFERENCES "public"."cuentas_cobro"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cuentas_cobro" ADD CONSTRAINT "cuentas_cobro_reemplaza_a_cuentas_cobro_id_fk" FOREIGN KEY ("reemplaza_a") REFERENCES "public"."cuentas_cobro"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cuentas_cobro" ADD CONSTRAINT "cuentas_cobro_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cuentas_cobro_solicitud_key" ON "cuentas_cobro" USING btree ("solicitud","persona_id") WHERE solicitud is not null;--> statement-breakpoint
CREATE INDEX "idx_cuentas_cobro_reemplaza_a" ON "cuentas_cobro" USING btree ("reemplaza_a") WHERE reemplaza_a is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "cuentas_cobro_mensualidad_key" ON "cuentas_cobro" USING btree ("persona_id","anio","mes") WHERE concepto = 'mensualidad' and motivo_anulacion is distinct from 'reemitir';--> statement-breakpoint
ALTER TABLE "cuentas_cobro" ADD CONSTRAINT "cuentas_cobro_motivo_anulacion_check" CHECK ("cuentas_cobro"."motivo_anulacion" is null or "cuentas_cobro"."estado" = 'anulada');--> statement-breakpoint
ALTER TABLE "cuentas_cobro" ADD CONSTRAINT "cuentas_cobro_reemplaza_a_check" CHECK ("cuentas_cobro"."reemplaza_a" is null or "cuentas_cobro"."concepto" = 'mensualidad');--> statement-breakpoint
ALTER TABLE "recordatorios_cobro" ENABLE ROW LEVEL SECURITY;
