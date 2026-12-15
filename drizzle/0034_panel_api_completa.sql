CREATE TYPE "public"."alcance_comunicado" AS ENUM('academia', 'sede', 'categoria', 'equipo');--> statement-breakpoint
CREATE TABLE "comunicados" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"academia_id" uuid NOT NULL,
	"titulo" text NOT NULL,
	"cuerpo" text NOT NULL,
	"alcance" "alcance_comunicado" NOT NULL,
	"sede_id" uuid,
	"categoria_id" uuid,
	"equipo_id" uuid,
	"creado_por" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comunicados_alcance_destino_check" CHECK (("comunicados"."alcance" = 'academia' and "comunicados"."sede_id" is null and "comunicados"."categoria_id" is null and "comunicados"."equipo_id" is null)
        or ("comunicados"."alcance" = 'sede' and "comunicados"."sede_id" is not null and "comunicados"."categoria_id" is null and "comunicados"."equipo_id" is null)
        or ("comunicados"."alcance" = 'categoria' and "comunicados"."categoria_id" is not null and "comunicados"."sede_id" is null and "comunicados"."equipo_id" is null)
        or ("comunicados"."alcance" = 'equipo' and "comunicados"."equipo_id" is not null and "comunicados"."sede_id" is null and "comunicados"."categoria_id" is null))
);
--> statement-breakpoint
CREATE TABLE "invitados_acceso" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"academia_id" uuid NOT NULL,
	"equipo_id" uuid NOT NULL,
	"nombre" text NOT NULL,
	"token_hash" text NOT NULL,
	"expira_en" timestamp with time zone NOT NULL,
	"revocado_en" timestamp with time zone,
	"creado_por" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invitados_acceso_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "personas" ADD COLUMN "foto_url" text;--> statement-breakpoint
ALTER TABLE "personas" ADD COLUMN "foto_autorizada_en" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "entrenamientos" ADD COLUMN "objetivo" text;--> statement-breakpoint
ALTER TABLE "entrenamientos" ADD COLUMN "ejercicios" text;--> statement-breakpoint
ALTER TABLE "sesiones" ADD COLUMN "equipo_invitado_id" uuid;--> statement-breakpoint
ALTER TABLE "sesiones" ADD COLUMN "invitado_id" uuid;--> statement-breakpoint
ALTER TABLE "comunicados" ADD CONSTRAINT "comunicados_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comunicados" ADD CONSTRAINT "comunicados_sede_id_sedes_id_fk" FOREIGN KEY ("sede_id") REFERENCES "public"."sedes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comunicados" ADD CONSTRAINT "comunicados_categoria_id_categorias_id_fk" FOREIGN KEY ("categoria_id") REFERENCES "public"."categorias"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comunicados" ADD CONSTRAINT "comunicados_equipo_id_equipos_id_fk" FOREIGN KEY ("equipo_id") REFERENCES "public"."equipos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comunicados" ADD CONSTRAINT "comunicados_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitados_acceso" ADD CONSTRAINT "invitados_acceso_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitados_acceso" ADD CONSTRAINT "invitados_acceso_equipo_id_equipos_id_fk" FOREIGN KEY ("equipo_id") REFERENCES "public"."equipos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitados_acceso" ADD CONSTRAINT "invitados_acceso_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_comunicados_academia_fecha" ON "comunicados" USING btree ("academia_id","creado_en" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_invitados_acceso_academia" ON "invitados_acceso" USING btree ("academia_id","creado_en" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "sesiones" ADD CONSTRAINT "sesiones_equipo_invitado_id_equipos_id_fk" FOREIGN KEY ("equipo_invitado_id") REFERENCES "public"."equipos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sesiones" ADD CONSTRAINT "sesiones_invitado_id_invitados_acceso_id_fk" FOREIGN KEY ("invitado_id") REFERENCES "public"."invitados_acceso"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_sesiones_invitado" ON "sesiones" USING btree ("invitado_id") WHERE invitado_id is not null;--> statement-breakpoint
-- Coherente con C10: RLS activo sin policies, solo el backend accede.
ALTER TABLE "comunicados" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "invitados_acceso" ENABLE ROW LEVEL SECURITY;
