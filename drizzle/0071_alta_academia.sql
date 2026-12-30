CREATE TABLE "altas_academia" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"intento_id" uuid,
	"academia" text NOT NULL,
	"ciudad" text NOT NULL,
	"nombre" text,
	"celular" text,
	"version_terminos" text NOT NULL,
	"resultado" text,
	"usuario_id" uuid,
	"academia_id" uuid,
	"creada_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "altas_academia_intento_id_unique" UNIQUE("intento_id"),
	CONSTRAINT "altas_academia_resultado_check" CHECK ("altas_academia"."resultado" in ('creada', 'ya_dirige', 'prueba_usada', 'usa_telegram'))
);
--> statement-breakpoint
ALTER TABLE "altas_academia" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "academias" ADD COLUMN "ciudad" text;--> statement-breakpoint
ALTER TABLE "altas_academia" ADD CONSTRAINT "altas_academia_intento_id_intentos_ingreso_id_fk" FOREIGN KEY ("intento_id") REFERENCES "public"."intentos_ingreso"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "altas_academia" ADD CONSTRAINT "altas_academia_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "altas_academia" ADD CONSTRAINT "altas_academia_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_altas_academia_creada" ON "altas_academia" USING btree ("creada_en");--> statement-breakpoint
CREATE INDEX "idx_altas_academia_usuario" ON "altas_academia" USING btree ("usuario_id");