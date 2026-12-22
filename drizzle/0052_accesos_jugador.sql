ALTER TYPE "public"."tipo_autorizacion_acudiente" ADD VALUE 'acceso_jugador';--> statement-breakpoint
CREATE TABLE "accesos_jugador" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"academia_id" uuid NOT NULL,
	"persona_id" uuid NOT NULL,
	"autorizado_por" uuid NOT NULL,
	"enlace_hash" text NOT NULL,
	"enlace_vence_en" timestamp with time zone NOT NULL,
	"canjeado_en" timestamp with time zone,
	"sesion_hash" text,
	"sesion_vence_en" timestamp with time zone,
	"ultimo_uso_en" timestamp with time zone,
	"dispositivo" text,
	"revocado_en" timestamp with time zone,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "accesos_jugador_enlace_hash_unique" UNIQUE("enlace_hash"),
	CONSTRAINT "accesos_jugador_sesion_hash_unique" UNIQUE("sesion_hash")
);
--> statement-breakpoint
ALTER TABLE "accesos_jugador" ADD CONSTRAINT "accesos_jugador_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accesos_jugador" ADD CONSTRAINT "accesos_jugador_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accesos_jugador" ADD CONSTRAINT "accesos_jugador_autorizado_por_usuarios_id_fk" FOREIGN KEY ("autorizado_por") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_accesos_jugador_persona" ON "accesos_jugador" USING btree ("persona_id");--> statement-breakpoint
CREATE INDEX "idx_accesos_jugador_autorizado_por" ON "accesos_jugador" USING btree ("autorizado_por");--> statement-breakpoint
ALTER TABLE "accesos_jugador" ENABLE ROW LEVEL SECURITY;