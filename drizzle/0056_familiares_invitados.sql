CREATE TYPE "public"."plan_invitado" AS ENUM('basico', 'premium');--> statement-breakpoint
CREATE TABLE "familiares_invitados" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"persona_id" uuid NOT NULL,
	"invitado_por" uuid NOT NULL,
	"nombre" text NOT NULL,
	"parentesco" text NOT NULL,
	"plan" "plan_invitado" DEFAULT 'basico' NOT NULL,
	"version_texto" text NOT NULL,
	"enlace_hash" text NOT NULL,
	"enlace_vence_en" timestamp with time zone NOT NULL,
	"canjeado_en" timestamp with time zone,
	"sesion_hash" text,
	"sesion_vence_en" timestamp with time zone,
	"compromiso_en" timestamp with time zone,
	"ultimo_uso_en" timestamp with time zone,
	"revocado_en" timestamp with time zone,
	"revocado_por" uuid,
	"motivo_academia" text,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "familiares_invitados_enlace_hash_unique" UNIQUE("enlace_hash"),
	CONSTRAINT "familiares_invitados_sesion_hash_unique" UNIQUE("sesion_hash")
);
--> statement-breakpoint
ALTER TABLE "denuncias_foto" DROP CONSTRAINT "denuncias_foto_un_solo_autor";--> statement-breakpoint
ALTER TABLE "reacciones" DROP CONSTRAINT "reacciones_autor_check";--> statement-breakpoint
ALTER TABLE "denuncias_foto" ADD COLUMN "invitado_id" uuid;--> statement-breakpoint
ALTER TABLE "reacciones" ADD COLUMN "invitado_id" uuid;--> statement-breakpoint
ALTER TABLE "familiares_invitados" ADD CONSTRAINT "familiares_invitados_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "familiares_invitados" ADD CONSTRAINT "familiares_invitados_invitado_por_usuarios_id_fk" FOREIGN KEY ("invitado_por") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "familiares_invitados" ADD CONSTRAINT "familiares_invitados_revocado_por_usuarios_id_fk" FOREIGN KEY ("revocado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_familiares_invitados_persona" ON "familiares_invitados" USING btree ("persona_id");--> statement-breakpoint
CREATE INDEX "idx_familiares_invitados_invitado_por" ON "familiares_invitados" USING btree ("invitado_por");--> statement-breakpoint
ALTER TABLE "denuncias_foto" ADD CONSTRAINT "denuncias_foto_invitado_id_familiares_invitados_id_fk" FOREIGN KEY ("invitado_id") REFERENCES "public"."familiares_invitados"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reacciones" ADD CONSTRAINT "reacciones_invitado_id_familiares_invitados_id_fk" FOREIGN KEY ("invitado_id") REFERENCES "public"."familiares_invitados"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_denuncias_foto_invitado" ON "denuncias_foto" USING btree ("invitado_id");--> statement-breakpoint
CREATE INDEX "idx_reacciones_invitado" ON "reacciones" USING btree ("invitado_id");--> statement-breakpoint
ALTER TABLE "reacciones" ADD CONSTRAINT "reacciones_invitado_key" UNIQUE("publicacion_id","invitado_id");--> statement-breakpoint
ALTER TABLE "reacciones" ADD CONSTRAINT "reacciones_foto_invitado_key" UNIQUE("foto_id","invitado_id");--> statement-breakpoint
ALTER TABLE "denuncias_foto" ADD CONSTRAINT "denuncias_foto_un_solo_autor" CHECK (num_nonnulls("denuncias_foto"."usuario_id", "denuncias_foto"."persona_id", "denuncias_foto"."invitado_id") <= 1);--> statement-breakpoint
ALTER TABLE "reacciones" ADD CONSTRAINT "reacciones_autor_check" CHECK (num_nonnulls("reacciones"."usuario_id", "reacciones"."persona_id", "reacciones"."invitado_id") = 1);--> statement-breakpoint
ALTER TABLE "familiares_invitados" ENABLE ROW LEVEL SECURITY;