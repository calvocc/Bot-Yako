CREATE TYPE "public"."tipo_publicacion" AS ENUM('partido', 'jugador_partido', 'jugador_logros');--> statement-breakpoint
CREATE TYPE "public"."tipo_reaccion" AS ENUM('aplauso', 'balon', 'fuerza', 'corazon');--> statement-breakpoint
ALTER TYPE "public"."tipo_autorizacion_acudiente" ADD VALUE 'muro_equipo';--> statement-breakpoint
CREATE TABLE "publicaciones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tipo" "tipo_publicacion" NOT NULL,
	"equipo_id" uuid NOT NULL,
	"partido_id" uuid,
	"jugador_id" uuid,
	"fecha" date NOT NULL,
	"oculta_en" timestamp with time zone,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "publicaciones_partido_check" CHECK (("publicaciones"."tipo" = 'jugador_logros') = ("publicaciones"."partido_id" is null)),
	CONSTRAINT "publicaciones_jugador_check" CHECK (("publicaciones"."tipo" = 'partido') = ("publicaciones"."jugador_id" is null))
);
--> statement-breakpoint
CREATE TABLE "reacciones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"publicacion_id" uuid NOT NULL,
	"usuario_id" uuid,
	"persona_id" uuid,
	"tipo" "tipo_reaccion" NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reacciones_usuario_key" UNIQUE("publicacion_id","usuario_id"),
	CONSTRAINT "reacciones_persona_key" UNIQUE("publicacion_id","persona_id"),
	CONSTRAINT "reacciones_autor_check" CHECK (num_nonnulls("reacciones"."usuario_id", "reacciones"."persona_id") = 1)
);
--> statement-breakpoint
ALTER TABLE "autorizaciones_acudiente" ADD COLUMN "registrada_por" uuid;--> statement-breakpoint
ALTER TABLE "autorizaciones_acudiente" ADD COLUMN "firmada_por" text;--> statement-breakpoint
ALTER TABLE "publicaciones" ADD CONSTRAINT "publicaciones_equipo_id_equipos_id_fk" FOREIGN KEY ("equipo_id") REFERENCES "public"."equipos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publicaciones" ADD CONSTRAINT "publicaciones_partido_id_partidos_id_fk" FOREIGN KEY ("partido_id") REFERENCES "public"."partidos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publicaciones" ADD CONSTRAINT "publicaciones_jugador_id_jugadores_id_fk" FOREIGN KEY ("jugador_id") REFERENCES "public"."jugadores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reacciones" ADD CONSTRAINT "reacciones_publicacion_id_publicaciones_id_fk" FOREIGN KEY ("publicacion_id") REFERENCES "public"."publicaciones"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reacciones" ADD CONSTRAINT "reacciones_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reacciones" ADD CONSTRAINT "reacciones_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_publicacion_partido" ON "publicaciones" USING btree ("partido_id") WHERE tipo = 'partido';--> statement-breakpoint
CREATE UNIQUE INDEX "uq_publicacion_jugador" ON "publicaciones" USING btree ("partido_id","jugador_id") WHERE tipo = 'jugador_partido';--> statement-breakpoint
CREATE UNIQUE INDEX "uq_publicacion_logros" ON "publicaciones" USING btree ("jugador_id","fecha") WHERE tipo = 'jugador_logros';--> statement-breakpoint
CREATE INDEX "idx_publicaciones_equipo" ON "publicaciones" USING btree ("equipo_id","fecha" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_publicaciones_jugador" ON "publicaciones" USING btree ("jugador_id","fecha" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_reacciones_usuario" ON "reacciones" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "idx_reacciones_persona" ON "reacciones" USING btree ("persona_id");--> statement-breakpoint
ALTER TABLE "autorizaciones_acudiente" ADD CONSTRAINT "autorizaciones_acudiente_registrada_por_usuarios_id_fk" FOREIGN KEY ("registrada_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publicaciones" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "reacciones" ENABLE ROW LEVEL SECURITY;