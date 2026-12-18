CREATE TYPE "public"."estado_personal_academia" AS ENUM('pendiente', 'activo', 'suspendido');--> statement-breakpoint
CREATE TABLE "academia_personal" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"academia_id" uuid NOT NULL,
	"usuario_id" uuid,
	"nombre" text NOT NULL,
	"cargo" text,
	"celular" text,
	"correo" text,
	"notas" text,
	"estado" "estado_personal_academia" DEFAULT 'pendiente' NOT NULL,
	"rol_base" "rol_equipo" DEFAULT 'editor' NOT NULL,
	"todos_los_equipos" boolean DEFAULT false NOT NULL,
	"permisos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"creado_por" uuid,
	"activado_en" timestamp with time zone,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "academia_personal_equipos" (
	"personal_id" uuid NOT NULL,
	"equipo_id" uuid NOT NULL,
	"rol_equipo" "rol_equipo" DEFAULT 'editor' NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "academia_personal_equipos_personal_id_equipo_id_pk" PRIMARY KEY("personal_id","equipo_id")
);
--> statement-breakpoint
CREATE TABLE "academia_personal_invitaciones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"personal_id" uuid NOT NULL,
	"token" text NOT NULL,
	"codigo" text NOT NULL,
	"expira_en" timestamp with time zone NOT NULL,
	"canjeada_en" timestamp with time zone,
	"revocada_en" timestamp with time zone,
	"creado_por" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "academia_personal_invitaciones_token_unique" UNIQUE("token"),
	CONSTRAINT "academia_personal_invitaciones_codigo_unique" UNIQUE("codigo")
);
--> statement-breakpoint
ALTER TABLE "academia_personal" ADD CONSTRAINT "academia_personal_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "academia_personal" ADD CONSTRAINT "academia_personal_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "academia_personal" ADD CONSTRAINT "academia_personal_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "academia_personal_equipos" ADD CONSTRAINT "academia_personal_equipos_personal_id_academia_personal_id_fk" FOREIGN KEY ("personal_id") REFERENCES "public"."academia_personal"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "academia_personal_equipos" ADD CONSTRAINT "academia_personal_equipos_equipo_id_equipos_id_fk" FOREIGN KEY ("equipo_id") REFERENCES "public"."equipos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "academia_personal_invitaciones" ADD CONSTRAINT "academia_personal_invitaciones_personal_id_academia_personal_id_fk" FOREIGN KEY ("personal_id") REFERENCES "public"."academia_personal"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "academia_personal_invitaciones" ADD CONSTRAINT "academia_personal_invitaciones_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_academia_personal_academia" ON "academia_personal" USING btree ("academia_id","estado");--> statement-breakpoint
CREATE INDEX "idx_academia_personal_usuario" ON "academia_personal" USING btree ("usuario_id");--> statement-breakpoint
CREATE UNIQUE INDEX "academia_personal_academia_usuario_key" ON "academia_personal" USING btree ("academia_id","usuario_id") WHERE "academia_personal"."usuario_id" is not null;--> statement-breakpoint
CREATE INDEX "idx_academia_personal_equipos_equipo" ON "academia_personal_equipos" USING btree ("equipo_id");--> statement-breakpoint
CREATE INDEX "idx_academia_personal_inv_personal" ON "academia_personal_invitaciones" USING btree ("personal_id");--> statement-breakpoint
CREATE INDEX "idx_academia_personal_inv_codigo" ON "academia_personal_invitaciones" USING btree ("codigo");