CREATE TABLE "altas_familia" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"intento_id" uuid,
	"tipo" text NOT NULL,
	"equipo" text,
	"tiempos" smallint,
	"minutos" smallint,
	"nino" text,
	"dorsal" smallint,
	"codigo" text,
	"nombre" text,
	"celular" text,
	"celular_verificado" boolean DEFAULT false NOT NULL,
	"version_terminos" text NOT NULL,
	"resultado" text,
	"usuario_id" uuid,
	"equipo_id" uuid,
	"creada_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "altas_familia_intento_id_unique" UNIQUE("intento_id"),
	CONSTRAINT "altas_familia_tipo_check" CHECK (("altas_familia"."tipo" = 'equipo' and num_nonnulls("altas_familia"."equipo", "altas_familia"."tiempos", "altas_familia"."minutos") = 3)
        or ("altas_familia"."tipo" = 'codigo' and "altas_familia"."codigo" is not null)),
	CONSTRAINT "altas_familia_resultado_check" CHECK ("altas_familia"."resultado" is null or "altas_familia"."resultado" in ('lista', 'usa_telegram'))
);
--> statement-breakpoint
ALTER TABLE "altas_familia" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "equipos_familia" (
	"equipo_id" uuid PRIMARY KEY NOT NULL,
	"dueno_id" uuid NOT NULL,
	"codigo" text NOT NULL,
	"codigo_activo" boolean DEFAULT true NOT NULL,
	"unido_a" uuid,
	"ninos_unidos" jsonb,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "equipos_familia_codigo_unique" UNIQUE("codigo")
);
--> statement-breakpoint
ALTER TABLE "equipos_familia" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "eventos_sumados" (
	"evento_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "eventos_sumados_evento_id_usuario_id_pk" PRIMARY KEY("evento_id","usuario_id")
);
--> statement-breakpoint
ALTER TABLE "eventos_sumados" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "familias_equipo" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"equipo_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"jugador_id" uuid,
	"plan" text NOT NULL,
	"estado" text DEFAULT 'pendiente' NOT NULL,
	"celular" text,
	"celular_verificado" boolean DEFAULT false NOT NULL,
	"nino_nombre" text NOT NULL,
	"dorsal" smallint,
	"posicion" "posicion_jugador",
	"mostrar_al_equipo" boolean DEFAULT false NOT NULL,
	"version_terminos" text NOT NULL,
	"trae_equipo_id" uuid,
	"creada_en" timestamp with time zone DEFAULT now() NOT NULL,
	"decidida_por" uuid,
	"decidida_en" timestamp with time zone,
	"avisar_desde" timestamp with time zone,
	"aviso_visto_en" timestamp with time zone,
	CONSTRAINT "familias_equipo_plan_check" CHECK ("familias_equipo"."plan" in ('jugador', 'equipo')),
	CONSTRAINT "familias_equipo_estado_check" CHECK ("familias_equipo"."estado" in ('pendiente', 'confirmada', 'rechazada', 'cancelada', 'retirada')),
	CONSTRAINT "familias_equipo_confirmada_check" CHECK ("familias_equipo"."estado" <> 'confirmada' or "familias_equipo"."jugador_id" is not null)
);
--> statement-breakpoint
ALTER TABLE "familias_equipo" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "planes_nino" (
	"persona_id" uuid PRIMARY KEY NOT NULL,
	"plan" text NOT NULL,
	"gratis_desde" date NOT NULL,
	"gratis_hasta" date NOT NULL,
	"actualizado_por" uuid,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "planes_nino_plan_check" CHECK ("planes_nino"."plan" in ('jugador', 'equipo')),
	CONSTRAINT "planes_nino_gratis_check" CHECK ("planes_nino"."gratis_hasta" >= "planes_nino"."gratis_desde")
);
--> statement-breakpoint
ALTER TABLE "planes_nino" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "academias" ADD COLUMN "tipo" text DEFAULT 'academia' NOT NULL;--> statement-breakpoint
ALTER TABLE "altas_familia" ADD CONSTRAINT "altas_familia_intento_id_intentos_ingreso_id_fk" FOREIGN KEY ("intento_id") REFERENCES "public"."intentos_ingreso"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "altas_familia" ADD CONSTRAINT "altas_familia_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "altas_familia" ADD CONSTRAINT "altas_familia_equipo_id_equipos_id_fk" FOREIGN KEY ("equipo_id") REFERENCES "public"."equipos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipos_familia" ADD CONSTRAINT "equipos_familia_equipo_id_equipos_id_fk" FOREIGN KEY ("equipo_id") REFERENCES "public"."equipos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipos_familia" ADD CONSTRAINT "equipos_familia_dueno_id_usuarios_id_fk" FOREIGN KEY ("dueno_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipos_familia" ADD CONSTRAINT "equipos_familia_unido_a_equipos_id_fk" FOREIGN KEY ("unido_a") REFERENCES "public"."equipos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eventos_sumados" ADD CONSTRAINT "eventos_sumados_evento_id_eventos_id_fk" FOREIGN KEY ("evento_id") REFERENCES "public"."eventos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eventos_sumados" ADD CONSTRAINT "eventos_sumados_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "familias_equipo" ADD CONSTRAINT "familias_equipo_equipo_id_equipos_id_fk" FOREIGN KEY ("equipo_id") REFERENCES "public"."equipos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "familias_equipo" ADD CONSTRAINT "familias_equipo_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "familias_equipo" ADD CONSTRAINT "familias_equipo_jugador_id_jugadores_id_fk" FOREIGN KEY ("jugador_id") REFERENCES "public"."jugadores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "familias_equipo" ADD CONSTRAINT "familias_equipo_trae_equipo_id_equipos_id_fk" FOREIGN KEY ("trae_equipo_id") REFERENCES "public"."equipos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "familias_equipo" ADD CONSTRAINT "familias_equipo_decidida_por_usuarios_id_fk" FOREIGN KEY ("decidida_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planes_nino" ADD CONSTRAINT "planes_nino_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planes_nino" ADD CONSTRAINT "planes_nino_actualizado_por_usuarios_id_fk" FOREIGN KEY ("actualizado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_altas_familia_creada" ON "altas_familia" USING btree ("creada_en");--> statement-breakpoint
CREATE INDEX "idx_altas_familia_celular" ON "altas_familia" USING btree ("celular","creada_en");--> statement-breakpoint
CREATE INDEX "idx_altas_familia_usuario" ON "altas_familia" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "idx_altas_familia_equipo" ON "altas_familia" USING btree ("equipo_id");--> statement-breakpoint
CREATE INDEX "idx_equipos_familia_dueno" ON "equipos_familia" USING btree ("dueno_id");--> statement-breakpoint
CREATE INDEX "idx_equipos_familia_unido" ON "equipos_familia" USING btree ("unido_a");--> statement-breakpoint
CREATE INDEX "idx_eventos_sumados_usuario" ON "eventos_sumados" USING btree ("usuario_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_familias_equipo_nino" ON "familias_equipo" USING btree ("equipo_id","usuario_id","jugador_id") WHERE "familias_equipo"."estado" in ('pendiente', 'confirmada') and "familias_equipo"."jugador_id" is not null;--> statement-breakpoint
CREATE INDEX "idx_familias_equipo_equipo" ON "familias_equipo" USING btree ("equipo_id","estado");--> statement-breakpoint
CREATE INDEX "idx_familias_equipo_usuario" ON "familias_equipo" USING btree ("usuario_id","estado");--> statement-breakpoint
CREATE INDEX "idx_familias_equipo_jugador" ON "familias_equipo" USING btree ("jugador_id");--> statement-breakpoint
CREATE INDEX "idx_familias_equipo_trae" ON "familias_equipo" USING btree ("trae_equipo_id");--> statement-breakpoint
CREATE INDEX "idx_familias_equipo_decidida_por" ON "familias_equipo" USING btree ("decidida_por");--> statement-breakpoint
CREATE INDEX "idx_familias_equipo_por_avisar" ON "familias_equipo" USING btree ("avisar_desde") WHERE "familias_equipo"."avisar_desde" is not null;--> statement-breakpoint
CREATE INDEX "idx_planes_nino_actualizado_por" ON "planes_nino" USING btree ("actualizado_por");--> statement-breakpoint
ALTER TABLE "academias" ADD CONSTRAINT "academias_tipo_check" CHECK ("academias"."tipo" in ('academia', 'familia'));