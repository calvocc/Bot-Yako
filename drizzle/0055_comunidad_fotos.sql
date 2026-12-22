CREATE TYPE "public"."estado_denuncia" AS ENUM('pendiente', 'restaurada', 'retirada');--> statement-breakpoint
CREATE TYPE "public"."estado_foto" AS ENUM('visible', 'en_revision', 'retirada');--> statement-breakpoint
CREATE TYPE "public"."motivo_denuncia_foto" AS ENUM('inadecuada', 'mi_hijo_no_deberia_aparecer', 'ofensiva', 'caso_grave', 'otro');--> statement-breakpoint
ALTER TYPE "public"."tipo_autorizacion_acudiente" ADD VALUE IF NOT EXISTS 'foto_comunidad';--> statement-breakpoint
CREATE TABLE "comunidad_bloqueos_graves" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"usuario_id" uuid NOT NULL,
	"academia_id" uuid NOT NULL,
	"denuncia_id" uuid,
	"personal_suspendido_id" uuid,
	"motivo" text NOT NULL,
	"creado_por" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"levantado_en" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "denuncias_foto" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"academia_id" uuid NOT NULL,
	"foto_id" uuid NOT NULL,
	"usuario_id" uuid,
	"persona_id" uuid,
	"motivo" "motivo_denuncia_foto" NOT NULL,
	"detalle" text,
	"es_caso_grave" boolean DEFAULT false NOT NULL,
	"estado" "estado_denuncia" DEFAULT 'pendiente' NOT NULL,
	"resolucion_nota" text,
	"resuelta_por" uuid,
	"resuelta_en" timestamp with time zone,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "denuncias_foto_un_solo_autor" CHECK (not ("denuncias_foto"."usuario_id" is not null and "denuncias_foto"."persona_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "foto_personas" (
	"foto_id" uuid NOT NULL,
	"persona_id" uuid NOT NULL,
	CONSTRAINT "foto_personas_foto_id_persona_id_pk" PRIMARY KEY("foto_id","persona_id")
);
--> statement-breakpoint
CREATE TABLE "fotos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"academia_id" uuid NOT NULL,
	"equipo_id" uuid NOT NULL,
	"partido_id" uuid NOT NULL,
	"jugador_id" uuid,
	"subida_por" uuid NOT NULL,
	"clave_r2" text NOT NULL,
	"mime_type" text NOT NULL,
	"estado" "estado_foto" DEFAULT 'visible' NOT NULL,
	"retirada_en" timestamp with time zone,
	"evidencia_hasta" timestamp with time zone,
	"evidencia_purgada_en" timestamp with time zone,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "reacciones" ALTER COLUMN "publicacion_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "reacciones" ADD COLUMN "foto_id" uuid;--> statement-breakpoint
ALTER TABLE "comunidad_bloqueos_graves" ADD CONSTRAINT "comunidad_bloqueos_graves_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comunidad_bloqueos_graves" ADD CONSTRAINT "comunidad_bloqueos_graves_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comunidad_bloqueos_graves" ADD CONSTRAINT "comunidad_bloqueos_graves_denuncia_id_denuncias_foto_id_fk" FOREIGN KEY ("denuncia_id") REFERENCES "public"."denuncias_foto"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comunidad_bloqueos_graves" ADD CONSTRAINT "comunidad_bloqueos_graves_personal_suspendido_id_academia_personal_id_fk" FOREIGN KEY ("personal_suspendido_id") REFERENCES "public"."academia_personal"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comunidad_bloqueos_graves" ADD CONSTRAINT "comunidad_bloqueos_graves_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "denuncias_foto" ADD CONSTRAINT "denuncias_foto_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "denuncias_foto" ADD CONSTRAINT "denuncias_foto_foto_id_fotos_id_fk" FOREIGN KEY ("foto_id") REFERENCES "public"."fotos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "denuncias_foto" ADD CONSTRAINT "denuncias_foto_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "denuncias_foto" ADD CONSTRAINT "denuncias_foto_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "denuncias_foto" ADD CONSTRAINT "denuncias_foto_resuelta_por_usuarios_id_fk" FOREIGN KEY ("resuelta_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "foto_personas" ADD CONSTRAINT "foto_personas_foto_id_fotos_id_fk" FOREIGN KEY ("foto_id") REFERENCES "public"."fotos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "foto_personas" ADD CONSTRAINT "foto_personas_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fotos" ADD CONSTRAINT "fotos_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fotos" ADD CONSTRAINT "fotos_equipo_id_equipos_id_fk" FOREIGN KEY ("equipo_id") REFERENCES "public"."equipos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fotos" ADD CONSTRAINT "fotos_partido_id_partidos_id_fk" FOREIGN KEY ("partido_id") REFERENCES "public"."partidos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fotos" ADD CONSTRAINT "fotos_jugador_id_jugadores_id_fk" FOREIGN KEY ("jugador_id") REFERENCES "public"."jugadores"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fotos" ADD CONSTRAINT "fotos_subida_por_usuarios_id_fk" FOREIGN KEY ("subida_por") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_comunidad_bloqueos_graves_usuario_activo" ON "comunidad_bloqueos_graves" USING btree ("usuario_id") WHERE "comunidad_bloqueos_graves"."levantado_en" is null;--> statement-breakpoint
CREATE INDEX "idx_denuncias_foto_academia_estado" ON "denuncias_foto" USING btree ("academia_id","estado","creado_en");--> statement-breakpoint
CREATE INDEX "idx_denuncias_foto_foto" ON "denuncias_foto" USING btree ("foto_id");--> statement-breakpoint
CREATE INDEX "idx_denuncias_foto_persona" ON "denuncias_foto" USING btree ("persona_id");--> statement-breakpoint
CREATE INDEX "idx_foto_personas_persona" ON "foto_personas" USING btree ("persona_id");--> statement-breakpoint
CREATE INDEX "idx_fotos_partido_visible" ON "fotos" USING btree ("partido_id","creado_en") WHERE "fotos"."estado" = 'visible';--> statement-breakpoint
CREATE INDEX "idx_fotos_jugador_visible" ON "fotos" USING btree ("jugador_id","creado_en") WHERE "fotos"."estado" = 'visible';--> statement-breakpoint
CREATE INDEX "idx_fotos_academia_autor_estado" ON "fotos" USING btree ("academia_id","subida_por","estado");--> statement-breakpoint
CREATE INDEX "idx_fotos_equipo" ON "fotos" USING btree ("equipo_id","creado_en");--> statement-breakpoint
CREATE INDEX "idx_fotos_evidencia_pendiente" ON "fotos" USING btree ("evidencia_hasta") WHERE "fotos"."estado" = 'retirada' and "fotos"."evidencia_hasta" is not null and "fotos"."evidencia_purgada_en" is null;--> statement-breakpoint
ALTER TABLE "reacciones" ADD CONSTRAINT "reacciones_foto_id_fotos_id_fk" FOREIGN KEY ("foto_id") REFERENCES "public"."fotos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_reacciones_foto" ON "reacciones" USING btree ("foto_id") WHERE "reacciones"."foto_id" is not null;--> statement-breakpoint
ALTER TABLE "reacciones" ADD CONSTRAINT "reacciones_foto_usuario_key" UNIQUE("foto_id","usuario_id");--> statement-breakpoint
ALTER TABLE "reacciones" ADD CONSTRAINT "reacciones_foto_persona_key" UNIQUE("foto_id","persona_id");--> statement-breakpoint
ALTER TABLE "reacciones" ADD CONSTRAINT "reacciones_objetivo_check" CHECK (num_nonnulls("reacciones"."publicacion_id", "reacciones"."foto_id") = 1);--> statement-breakpoint
ALTER TABLE "fotos" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "foto_personas" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "denuncias_foto" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "comunidad_bloqueos_graves" ENABLE ROW LEVEL SECURITY;