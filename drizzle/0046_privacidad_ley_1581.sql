CREATE TYPE "public"."estado_solicitud_privacidad" AS ENUM('pendiente', 'en_revision', 'atendida', 'rechazada');--> statement-breakpoint
CREATE TYPE "public"."tipo_solicitud_privacidad" AS ENUM('supresion', 'rectificacion', 'revocatoria');--> statement-breakpoint
CREATE TABLE "solicitudes_privacidad" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"radicado" text NOT NULL,
	"academia_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"persona_id" uuid,
	"tipo" "tipo_solicitud_privacidad" NOT NULL,
	"motivo" text NOT NULL,
	"estado" "estado_solicitud_privacidad" DEFAULT 'pendiente' NOT NULL,
	"plazo_legal_en" timestamp with time zone NOT NULL,
	"respuesta" text,
	"anonimizado" boolean DEFAULT false NOT NULL,
	"resuelto_por" uuid,
	"resuelto_en" timestamp with time zone,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "solicitudes_privacidad_radicado_unique" UNIQUE("radicado")
);
--> statement-breakpoint
ALTER TABLE "solicitudes_privacidad" ADD CONSTRAINT "solicitudes_privacidad_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "solicitudes_privacidad" ADD CONSTRAINT "solicitudes_privacidad_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "solicitudes_privacidad" ADD CONSTRAINT "solicitudes_privacidad_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "solicitudes_privacidad" ADD CONSTRAINT "solicitudes_privacidad_resuelto_por_usuarios_id_fk" FOREIGN KEY ("resuelto_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_solicitudes_privacidad_academia" ON "solicitudes_privacidad" USING btree ("academia_id","estado","creado_en");--> statement-breakpoint
CREATE INDEX "idx_solicitudes_privacidad_usuario" ON "solicitudes_privacidad" USING btree ("usuario_id","creado_en");--> statement-breakpoint
CREATE INDEX "idx_solicitudes_privacidad_persona" ON "solicitudes_privacidad" USING btree ("persona_id");