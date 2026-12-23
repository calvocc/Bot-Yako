CREATE TYPE "public"."estado_envio_whatsapp" AS ENUM('pendiente', 'enviado', 'entregado', 'leido', 'fallido', 'sin_enviar');--> statement-breakpoint
CREATE TYPE "public"."forma_envio_whatsapp" AS ENUM('normal', 'plantilla', 'telegram');--> statement-breakpoint
CREATE TYPE "public"."tipo_envio_whatsapp" AS ENUM('partido', 'cobro_nuevo', 'cobro_recordatorio', 'pago', 'comunicado');--> statement-breakpoint
ALTER TYPE "public"."tipo_aviso_staff" ADD VALUE 'whatsapp_mensajes';--> statement-breakpoint
CREATE TABLE "whatsapp_envios" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"academia_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"tipo" "tipo_envio_whatsapp" NOT NULL,
	"referencia" text NOT NULL,
	"estado" "estado_envio_whatsapp" DEFAULT 'pendiente' NOT NULL,
	"forma" "forma_envio_whatsapp",
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"enviar_desde" timestamp with time zone,
	"intentos" smallint DEFAULT 0 NOT NULL,
	"enviado_en" timestamp with time zone,
	"mensaje_id" text,
	"gastado_en" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "whatsapp_permisos" (
	"usuario_id" uuid PRIMARY KEY NOT NULL,
	"ultimo_mensaje_en" timestamp with time zone,
	"acepta" boolean,
	"respondido_en" timestamp with time zone,
	"version_texto" smallint,
	"partido" boolean DEFAULT true NOT NULL,
	"cobros" boolean DEFAULT true NOT NULL,
	"comunicados" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
ALTER TABLE "whatsapp_envios" ADD CONSTRAINT "whatsapp_envios_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_envios" ADD CONSTRAINT "whatsapp_envios_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_permisos" ADD CONSTRAINT "whatsapp_permisos_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_whatsapp_envios_novedad" ON "whatsapp_envios" USING btree ("usuario_id","tipo","referencia");--> statement-breakpoint
CREATE INDEX "idx_whatsapp_envios_gasto" ON "whatsapp_envios" USING btree ("academia_id","gastado_en") WHERE "whatsapp_envios"."gastado_en" is not null;--> statement-breakpoint
CREATE INDEX "idx_whatsapp_envios_academia" ON "whatsapp_envios" USING btree ("academia_id");--> statement-breakpoint
CREATE INDEX "idx_whatsapp_envios_creado" ON "whatsapp_envios" USING btree ("creado_en");--> statement-breakpoint
CREATE INDEX "idx_whatsapp_envios_mensaje" ON "whatsapp_envios" USING btree ("mensaje_id") WHERE "whatsapp_envios"."mensaje_id" is not null;--> statement-breakpoint
CREATE INDEX "idx_whatsapp_envios_por_enviar" ON "whatsapp_envios" USING btree ("enviar_desde") WHERE "whatsapp_envios"."enviar_desde" is not null;--> statement-breakpoint
ALTER TABLE "whatsapp_permisos" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "whatsapp_envios" ENABLE ROW LEVEL SECURITY;
