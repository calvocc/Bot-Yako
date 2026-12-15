CREATE TABLE "consultas_ia_academia" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"academia_id" uuid NOT NULL,
	"usuario_id" uuid,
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
ALTER TABLE "consultas_ia_academia" ADD CONSTRAINT "consultas_ia_academia_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consultas_ia_academia" ADD CONSTRAINT "consultas_ia_academia_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_consultas_ia_academia_fecha" ON "consultas_ia_academia" USING btree ("academia_id","creado_en");
-- Coherente con C10: RLS activo sin policies, solo el backend accede.
ALTER TABLE "consultas_ia_academia" ENABLE ROW LEVEL SECURITY;
