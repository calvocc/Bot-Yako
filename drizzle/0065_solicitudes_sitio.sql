CREATE TABLE "solicitudes_sitio" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tipo" text NOT NULL,
	"organizacion" text NOT NULL,
	"nombre" text NOT NULL,
	"whatsapp" text NOT NULL,
	"cantidad" integer,
	"intentos" smallint DEFAULT 0 NOT NULL,
	"ultimo_intento_en" timestamp with time zone,
	"enviada_en" timestamp with time zone,
	"creada_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "solicitudes_sitio_tipo_check" CHECK ("solicitudes_sitio"."tipo" in ('academia', 'torneo'))
);
--> statement-breakpoint
CREATE INDEX "idx_solicitudes_sitio_creada" ON "solicitudes_sitio" USING btree ("creada_en");--> statement-breakpoint
CREATE INDEX "idx_solicitudes_sitio_pendientes" ON "solicitudes_sitio" USING btree ("creada_en") WHERE "solicitudes_sitio"."enviada_en" is null;--> statement-breakpoint
ALTER TABLE "solicitudes_sitio" ENABLE ROW LEVEL SECURITY;