CREATE TABLE "consultas_ia" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"equipo_id" uuid NOT NULL,
	"proveedor" text NOT NULL,
	"modelo" text NOT NULL,
	"pregunta_anonima" text NOT NULL,
	"respuesta_anonima" text NOT NULL,
	"herramientas_usadas" jsonb NOT NULL,
	"tokens_entrada" integer NOT NULL,
	"tokens_salida" integer NOT NULL,
	"latencia_ms" integer NOT NULL,
	"calificacion" smallint,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "consultas_ia" ADD CONSTRAINT "consultas_ia_equipo_id_equipos_id_fk" FOREIGN KEY ("equipo_id") REFERENCES "public"."equipos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_consultas_ia_equipo_fecha" ON "consultas_ia" USING btree ("equipo_id","creado_en");--> statement-breakpoint
-- Coherente con C10: RLS activo sin policies deja la tabla inaccesible para
-- cualquiera que no sea el backend (que es su dueño y por eso no queda sujeto).
ALTER TABLE "consultas_ia" ENABLE ROW LEVEL SECURITY;
