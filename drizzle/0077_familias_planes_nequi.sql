CREATE TABLE "pagos_familia" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"persona_id" uuid NOT NULL,
	"usuario_id" uuid,
	"plan" text NOT NULL,
	"periodo" text NOT NULL,
	"monto" integer NOT NULL,
	"medio" text DEFAULT 'nequi' NOT NULL,
	"referencia" text,
	"comprobante_key" text,
	"estado" text DEFAULT 'pendiente' NOT NULL,
	"motivo_rechazo" text,
	"vigente_desde" date,
	"vigente_hasta" date,
	"revisado_por" uuid,
	"revisado_en" timestamp with time zone,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pagos_familia_plan_check" CHECK ("pagos_familia"."plan" in ('jugador', 'equipo', 'plus')),
	CONSTRAINT "pagos_familia_periodo_check" CHECK ("pagos_familia"."periodo" in ('mensual', 'anual')),
	CONSTRAINT "pagos_familia_monto_check" CHECK ("pagos_familia"."monto" >= 0),
	CONSTRAINT "pagos_familia_medio_check" CHECK ("pagos_familia"."medio" in ('nequi', 'manual', 'wompi')),
	CONSTRAINT "pagos_familia_estado_check" CHECK ("pagos_familia"."estado" in ('pendiente', 'aprobado', 'rechazado'))
);
--> statement-breakpoint
ALTER TABLE "pagos_familia" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "referidos_familia" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"referidor_usuario_id" uuid NOT NULL,
	"referido_persona_id" uuid NOT NULL,
	"referido_usuario_id" uuid,
	"pago_aprobado_id" uuid,
	"pagado_en" timestamp with time zone,
	"acreditado_en" timestamp with time zone,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "referidos_familia_referido_persona_id_unique" UNIQUE("referido_persona_id")
);
--> statement-breakpoint
ALTER TABLE "referidos_familia" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "planes_nino" DROP CONSTRAINT "planes_nino_plan_check";--> statement-breakpoint
ALTER TABLE "planes_nino" ADD COLUMN "vigente_hasta" date;--> statement-breakpoint
ALTER TABLE "planes_nino" ADD COLUMN "periodo" text;--> statement-breakpoint
ALTER TABLE "planes_nino" ADD COLUMN "primer_partido_gratis_id" uuid;--> statement-breakpoint
ALTER TABLE "planes_nino" ADD COLUMN "recordatorio_vencimiento_para" date;--> statement-breakpoint
ALTER TABLE "planes_nino" ADD COLUMN "referido_por_usuario_id" uuid;--> statement-breakpoint
ALTER TABLE "planes_nino" ADD COLUMN "meses_referidos_acumulados" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "pagos_familia" ADD CONSTRAINT "pagos_familia_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pagos_familia" ADD CONSTRAINT "pagos_familia_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pagos_familia" ADD CONSTRAINT "pagos_familia_revisado_por_usuarios_id_fk" FOREIGN KEY ("revisado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referidos_familia" ADD CONSTRAINT "referidos_familia_referidor_usuario_id_usuarios_id_fk" FOREIGN KEY ("referidor_usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referidos_familia" ADD CONSTRAINT "referidos_familia_referido_persona_id_personas_id_fk" FOREIGN KEY ("referido_persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referidos_familia" ADD CONSTRAINT "referidos_familia_referido_usuario_id_usuarios_id_fk" FOREIGN KEY ("referido_usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referidos_familia" ADD CONSTRAINT "referidos_familia_pago_aprobado_id_pagos_familia_id_fk" FOREIGN KEY ("pago_aprobado_id") REFERENCES "public"."pagos_familia"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_pagos_familia_persona" ON "pagos_familia" USING btree ("persona_id","creado_en" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_pagos_familia_estado" ON "pagos_familia" USING btree ("estado","creado_en" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "uq_pagos_familia_referencia_activa" ON "pagos_familia" USING btree (lower(trim("referencia"))) WHERE "pagos_familia"."estado" in ('pendiente', 'aprobado') and "pagos_familia"."referencia" is not null;--> statement-breakpoint
CREATE INDEX "idx_referidos_familia_referidor" ON "referidos_familia" USING btree ("referidor_usuario_id");--> statement-breakpoint
ALTER TABLE "planes_nino" ADD CONSTRAINT "planes_nino_primer_partido_gratis_id_partidos_id_fk" FOREIGN KEY ("primer_partido_gratis_id") REFERENCES "public"."partidos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planes_nino" ADD CONSTRAINT "planes_nino_referido_por_usuario_id_usuarios_id_fk" FOREIGN KEY ("referido_por_usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_planes_nino_vigente_hasta" ON "planes_nino" USING btree ("vigente_hasta");--> statement-breakpoint
ALTER TABLE "planes_nino" ADD CONSTRAINT "planes_nino_periodo_check" CHECK ("planes_nino"."periodo" is null or "planes_nino"."periodo" in ('mensual', 'anual'));--> statement-breakpoint
ALTER TABLE "planes_nino" ADD CONSTRAINT "planes_nino_plan_check" CHECK ("planes_nino"."plan" in ('gratis', 'jugador', 'equipo'));