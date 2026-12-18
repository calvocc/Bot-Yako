CREATE TYPE "public"."estado_cobro_torneo" AS ENUM('pendiente', 'gratis', 'pagado_creditos', 'pagado_manual', 'anulado');--> statement-breakpoint
CREATE TYPE "public"."motivo_credito_organizador" AS ENUM('referido_activado', 'canje_torneo', 'ajuste_manual');--> statement-breakpoint
CREATE TABLE "organizador_cobros_torneo" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organizador_id" uuid NOT NULL,
	"torneo_id" uuid NOT NULL,
	"monto" integer NOT NULL,
	"estado" "estado_cobro_torneo" DEFAULT 'pendiente' NOT NULL,
	"motivo_gratis" text,
	"creditos_usados" integer DEFAULT 0 NOT NULL,
	"referencia_pago" text,
	"pagado_en" timestamp with time zone,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organizador_cobros_torneo_torneo_id_unique" UNIQUE("torneo_id"),
	CONSTRAINT "organizador_cobros_torneo_referencia_pago_unique" UNIQUE("referencia_pago"),
	CONSTRAINT "organizador_cobros_torneo_monto_check" CHECK ("organizador_cobros_torneo"."monto" >= 0),
	CONSTRAINT "organizador_cobros_torneo_creditos_check" CHECK ("organizador_cobros_torneo"."creditos_usados" >= 0)
);
--> statement-breakpoint
CREATE TABLE "organizador_creditos_movimientos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organizador_id" uuid NOT NULL,
	"delta" integer NOT NULL,
	"motivo" "motivo_credito_organizador" NOT NULL,
	"torneo_id" uuid,
	"referido_id" uuid,
	"nota" text,
	"creado_por" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organizador_creditos_movimientos_referido_id_unique" UNIQUE("referido_id"),
	CONSTRAINT "organizador_creditos_mov_delta_check" CHECK ("organizador_creditos_movimientos"."delta" <> 0)
);
--> statement-breakpoint
ALTER TABLE "organizador_cobros_torneo" ADD CONSTRAINT "organizador_cobros_torneo_organizador_id_organizadores_id_fk" FOREIGN KEY ("organizador_id") REFERENCES "public"."organizadores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organizador_cobros_torneo" ADD CONSTRAINT "organizador_cobros_torneo_torneo_id_torneos_id_fk" FOREIGN KEY ("torneo_id") REFERENCES "public"."torneos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organizador_creditos_movimientos" ADD CONSTRAINT "organizador_creditos_movimientos_organizador_id_organizadores_id_fk" FOREIGN KEY ("organizador_id") REFERENCES "public"."organizadores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organizador_creditos_movimientos" ADD CONSTRAINT "organizador_creditos_movimientos_torneo_id_torneos_id_fk" FOREIGN KEY ("torneo_id") REFERENCES "public"."torneos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organizador_creditos_movimientos" ADD CONSTRAINT "organizador_creditos_movimientos_referido_id_torneo_referidos_id_fk" FOREIGN KEY ("referido_id") REFERENCES "public"."torneo_referidos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organizador_creditos_movimientos" ADD CONSTRAINT "organizador_creditos_movimientos_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_organizador_cobros_torneo_org" ON "organizador_cobros_torneo" USING btree ("organizador_id","estado");--> statement-breakpoint
CREATE INDEX "idx_organizador_creditos_mov_org" ON "organizador_creditos_movimientos" USING btree ("organizador_id","creado_en");--> statement-breakpoint
ALTER TABLE "organizador_cobros_torneo" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "organizador_creditos_movimientos" ENABLE ROW LEVEL SECURITY;