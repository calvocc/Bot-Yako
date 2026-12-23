CREATE TYPE "public"."tipo_aviso" AS ENUM('partido', 'fotos', 'reacciones');--> statement-breakpoint
CREATE TABLE "avisos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tipo" "tipo_aviso" NOT NULL,
	"usuario_id" uuid,
	"persona_id" uuid,
	"equipo_id" uuid,
	"partido_id" uuid,
	"fecha" date NOT NULL,
	"desde" timestamp with time zone,
	"hasta" timestamp with time zone,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"visto_en" timestamp with time zone,
	"enviar_desde" timestamp with time zone,
	"intentos" smallint DEFAULT 0 NOT NULL,
	"enviado_en" timestamp with time zone,
	"mensaje_id" text,
	"texto_hash" text,
	CONSTRAINT "avisos_destino_check" CHECK (num_nonnulls("avisos"."usuario_id", "avisos"."persona_id") = 1),
	CONSTRAINT "avisos_partido_check" CHECK (("avisos"."tipo" = 'reacciones') = ("avisos"."partido_id" is null) and ("avisos"."partido_id" is null) = ("avisos"."equipo_id" is null)),
	CONSTRAINT "avisos_ventana_check" CHECK (num_nonnulls("avisos"."desde", "avisos"."hasta") = case when "avisos"."tipo" = 'partido' then 0 else 2 end)
);
--> statement-breakpoint
CREATE TABLE "avisos_preferencias" (
	"usuario_id" uuid PRIMARY KEY NOT NULL,
	"telegram_partido" boolean DEFAULT true NOT NULL,
	"telegram_dia" boolean DEFAULT true NOT NULL,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "avisos" ADD CONSTRAINT "avisos_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "avisos" ADD CONSTRAINT "avisos_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "avisos" ADD CONSTRAINT "avisos_equipo_id_equipos_id_fk" FOREIGN KEY ("equipo_id") REFERENCES "public"."equipos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "avisos" ADD CONSTRAINT "avisos_partido_id_partidos_id_fk" FOREIGN KEY ("partido_id") REFERENCES "public"."partidos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "avisos_preferencias" ADD CONSTRAINT "avisos_preferencias_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_aviso_partido_usuario" ON "avisos" USING btree ("usuario_id","partido_id") WHERE tipo = 'partido';--> statement-breakpoint
CREATE UNIQUE INDEX "uq_aviso_partido_persona" ON "avisos" USING btree ("persona_id","partido_id") WHERE tipo = 'partido';--> statement-breakpoint
CREATE UNIQUE INDEX "uq_aviso_fotos_usuario" ON "avisos" USING btree ("usuario_id","partido_id","fecha") WHERE tipo = 'fotos';--> statement-breakpoint
CREATE UNIQUE INDEX "uq_aviso_fotos_persona" ON "avisos" USING btree ("persona_id","partido_id","fecha") WHERE tipo = 'fotos';--> statement-breakpoint
CREATE UNIQUE INDEX "uq_aviso_reacciones_usuario" ON "avisos" USING btree ("usuario_id","fecha") WHERE tipo = 'reacciones';--> statement-breakpoint
CREATE UNIQUE INDEX "uq_aviso_reacciones_persona" ON "avisos" USING btree ("persona_id","fecha") WHERE tipo = 'reacciones';--> statement-breakpoint
CREATE INDEX "idx_avisos_usuario" ON "avisos" USING btree ("usuario_id","creado_en" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_avisos_persona" ON "avisos" USING btree ("persona_id","creado_en" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_avisos_partido" ON "avisos" USING btree ("partido_id");--> statement-breakpoint
CREATE INDEX "idx_avisos_equipo" ON "avisos" USING btree ("equipo_id");--> statement-breakpoint
CREATE INDEX "idx_avisos_por_enviar" ON "avisos" USING btree ("enviar_desde") WHERE "avisos"."enviar_desde" is not null;--> statement-breakpoint
ALTER TABLE "avisos" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "avisos_preferencias" ENABLE ROW LEVEL SECURITY;
