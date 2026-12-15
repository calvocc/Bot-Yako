CREATE TYPE "public"."cara_sesion" AS ENUM('academia', 'familia');--> statement-breakpoint
CREATE TABLE "categorias" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"academia_id" uuid NOT NULL,
	"nombre" text NOT NULL,
	"orden" smallint DEFAULT 0 NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "categorias_academia_nombre_key" UNIQUE("academia_id","nombre")
);
--> statement-breakpoint
CREATE TABLE "sedes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"academia_id" uuid NOT NULL,
	"nombre" text NOT NULL,
	"direccion" text,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sedes_academia_nombre_key" UNIQUE("academia_id","nombre")
);
--> statement-breakpoint
CREATE TABLE "acudientes_contacto" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"persona_id" uuid NOT NULL,
	"celular" text NOT NULL,
	"nombre" text NOT NULL,
	"parentesco" text,
	"usuario_id" uuid,
	"anotado_por" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "acudientes_contacto_persona_celular_key" UNIQUE("persona_id","celular")
);
--> statement-breakpoint
CREATE TABLE "sesiones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"usuario_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"cara" "cara_sesion" NOT NULL,
	"dispositivo" text,
	"vence_en" timestamp with time zone NOT NULL,
	"ultimo_uso_en" timestamp with time zone DEFAULT now() NOT NULL,
	"revocada_en" timestamp with time zone,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sesiones_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "equipos" ADD COLUMN "sede_id" uuid;--> statement-breakpoint
ALTER TABLE "equipos" ADD COLUMN "categoria_id" uuid;--> statement-breakpoint
ALTER TABLE "categorias" ADD CONSTRAINT "categorias_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sedes" ADD CONSTRAINT "sedes_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acudientes_contacto" ADD CONSTRAINT "acudientes_contacto_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acudientes_contacto" ADD CONSTRAINT "acudientes_contacto_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acudientes_contacto" ADD CONSTRAINT "acudientes_contacto_anotado_por_usuarios_id_fk" FOREIGN KEY ("anotado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sesiones" ADD CONSTRAINT "sesiones_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_acudientes_contacto_celular" ON "acudientes_contacto" USING btree ("celular");--> statement-breakpoint
CREATE INDEX "idx_sesiones_usuario" ON "sesiones" USING btree ("usuario_id");--> statement-breakpoint
ALTER TABLE "equipos" ADD CONSTRAINT "equipos_sede_id_sedes_id_fk" FOREIGN KEY ("sede_id") REFERENCES "public"."sedes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipos" ADD CONSTRAINT "equipos_categoria_id_categorias_id_fk" FOREIGN KEY ("categoria_id") REFERENCES "public"."categorias"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Coherente con C10: RLS activo sin policies, solo el backend las ve.
ALTER TABLE "sedes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "categorias" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "acudientes_contacto" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sesiones" ENABLE ROW LEVEL SECURITY;
