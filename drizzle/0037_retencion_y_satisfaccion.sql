CREATE TYPE "public"."canal_interaccion_familia" AS ENUM('telegram', 'whatsapp', 'panel');--> statement-breakpoint
CREATE TYPE "public"."color_semaforo" AS ENUM('verde', 'amarillo', 'rojo');--> statement-breakpoint
CREATE TYPE "public"."estado_pregunta_familia" AS ENUM('pendiente', 'enviada', 'respondida', 'expirada');--> statement-breakpoint
CREATE TYPE "public"."tendencia_semaforo" AS ENUM('empeorando', 'estable', 'mejorando');--> statement-breakpoint
CREATE TYPE "public"."tipo_actividad_familia" AS ENUM('ficha_panel', 'pdf_nino', 'pdf_partido', 'carta_mvp', 'pagos_panel');--> statement-breakpoint
CREATE TYPE "public"."tipo_autorizacion_acudiente" AS ENUM('datos_y_encuestas', 'foto_menor');--> statement-breakpoint
CREATE TYPE "public"."tipo_pregunta_familia" AS ENUM('primer_mes', 'post_partido_pocos_minutos', 'nps_trimestral', 'seguimiento_mejora', 'voz_nino');--> statement-breakpoint
CREATE TABLE "actividad_familia" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"academia_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"persona_id" uuid,
	"tipo" "tipo_actividad_familia" NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "autorizaciones_acudiente" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"academia_id" uuid NOT NULL,
	"persona_id" uuid NOT NULL,
	"usuario_id" uuid,
	"celular" text,
	"tipo" "tipo_autorizacion_acudiente" NOT NULL,
	"otorgada" boolean DEFAULT true NOT NULL,
	"canal" "canal_interaccion_familia" NOT NULL,
	"version_texto" text DEFAULT 'v1' NOT NULL,
	"otorgada_en" timestamp with time zone DEFAULT now() NOT NULL,
	"revocada_en" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "configuracion_retencion" (
	"academia_id" uuid PRIMARY KEY NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"max_preguntas_mes" smallint DEFAULT 2 NOT NULL,
	"voz_nino_activa" boolean DEFAULT true NOT NULL,
	"encuesta_salida_activa" boolean DEFAULT true NOT NULL,
	"entrenador_ve_respuestas" boolean DEFAULT false NOT NULL,
	"dias_mora_alerta" smallint DEFAULT 15 NOT NULL,
	"pct_asistencia_alerta" smallint DEFAULT 60 NOT NULL,
	"partidos_sin_minutos_alerta" smallint DEFAULT 3 NOT NULL,
	"actualizado_por" uuid,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "configuracion_retencion_max_preguntas_check" CHECK ("configuracion_retencion"."max_preguntas_mes" between 0 and 10),
	CONSTRAINT "configuracion_retencion_dias_mora_check" CHECK ("configuracion_retencion"."dias_mora_alerta" between 1 and 90),
	CONSTRAINT "configuracion_retencion_pct_asistencia_check" CHECK ("configuracion_retencion"."pct_asistencia_alerta" between 10 and 95),
	CONSTRAINT "configuracion_retencion_partidos_sin_min_check" CHECK ("configuracion_retencion"."partidos_sin_minutos_alerta" between 1 and 15)
);
--> statement-breakpoint
CREATE TABLE "encuestas_salida" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"academia_id" uuid NOT NULL,
	"persona_id" uuid NOT NULL,
	"cambio_estado_id" uuid NOT NULL,
	"equipo_id" uuid,
	"sede_id" uuid,
	"estado" "estado_pregunta_familia" DEFAULT 'pendiente' NOT NULL,
	"motivo_principal" text,
	"motivo_otro" text,
	"disfrute" text,
	"volverian" text,
	"score_al_salir" smallint,
	"enviada_en" timestamp with time zone,
	"respondida_en" timestamp with time zone,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "encuestas_salida_cambio_estado_id_unique" UNIQUE("cambio_estado_id"),
	CONSTRAINT "encuestas_salida_score_check" CHECK ("encuestas_salida"."score_al_salir" is null or "encuestas_salida"."score_al_salir" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "preguntas_familia" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"academia_id" uuid NOT NULL,
	"persona_id" uuid NOT NULL,
	"acudiente_usuario_id" uuid,
	"clave_familia" text NOT NULL,
	"tipo" "tipo_pregunta_familia" NOT NULL,
	"referencia_id" uuid,
	"canal" "canal_interaccion_familia" NOT NULL,
	"estado" "estado_pregunta_familia" DEFAULT 'pendiente' NOT NULL,
	"enviada_en" timestamp with time zone,
	"expira_en" timestamp with time zone,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "respuestas_familia" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pregunta_id" uuid NOT NULL,
	"academia_id" uuid NOT NULL,
	"persona_id" uuid NOT NULL,
	"valor_codigo" text NOT NULL,
	"texto_libre" text,
	"canal_respuesta" "canal_interaccion_familia" NOT NULL,
	"respondida_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "respuestas_familia_pregunta_id_unique" UNIQUE("pregunta_id")
);
--> statement-breakpoint
CREATE TABLE "seguimientos_familia" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"academia_id" uuid NOT NULL,
	"semaforo_id" uuid NOT NULL,
	"usuario_id" uuid,
	"nota" text NOT NULL,
	"color_en_seguimiento" "color_semaforo" NOT NULL,
	"score_en_seguimiento" smallint NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "seguimientos_familia_score_check" CHECK ("seguimientos_familia"."score_en_seguimiento" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "semaforo_familia" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"academia_id" uuid NOT NULL,
	"clave_familia" text NOT NULL,
	"acudiente_usuario_id" uuid,
	"acudiente_celular" text,
	"acudiente_nombre" text,
	"persona_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"equipo_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"sede_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"color" "color_semaforo" DEFAULT 'verde' NOT NULL,
	"score" smallint DEFAULT 0 NOT NULL,
	"score_hace_7d" smallint,
	"tendencia" "tendencia_semaforo" DEFAULT 'estable' NOT NULL,
	"salida_programada" boolean DEFAULT false NOT NULL,
	"causa_principal" text,
	"accion_sugerida" text,
	"senales" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"ultimo_aviso_en" timestamp with time zone,
	"ultimo_aviso_score" smallint,
	"ultimo_aviso_color" "color_semaforo",
	"calculado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "semaforo_familia_academia_clave_key" UNIQUE("academia_id","clave_familia"),
	CONSTRAINT "semaforo_familia_score_check" CHECK ("semaforo_familia"."score" between 0 and 100),
	CONSTRAINT "semaforo_familia_score_7d_check" CHECK ("semaforo_familia"."score_hace_7d" is null or "semaforo_familia"."score_hace_7d" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "semaforo_familia_historial" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"academia_id" uuid NOT NULL,
	"semaforo_id" uuid NOT NULL,
	"fecha" date NOT NULL,
	"color" "color_semaforo" NOT NULL,
	"score" smallint NOT NULL,
	"causa_principal" text,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "semaforo_familia_historial_dia_key" UNIQUE("semaforo_id","fecha"),
	CONSTRAINT "semaforo_historial_score_check" CHECK ("semaforo_familia_historial"."score" between 0 and 100)
);
--> statement-breakpoint
ALTER TABLE "actividad_familia" ADD CONSTRAINT "actividad_familia_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actividad_familia" ADD CONSTRAINT "actividad_familia_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actividad_familia" ADD CONSTRAINT "actividad_familia_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autorizaciones_acudiente" ADD CONSTRAINT "autorizaciones_acudiente_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autorizaciones_acudiente" ADD CONSTRAINT "autorizaciones_acudiente_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autorizaciones_acudiente" ADD CONSTRAINT "autorizaciones_acudiente_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "configuracion_retencion" ADD CONSTRAINT "configuracion_retencion_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "configuracion_retencion" ADD CONSTRAINT "configuracion_retencion_actualizado_por_usuarios_id_fk" FOREIGN KEY ("actualizado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "encuestas_salida" ADD CONSTRAINT "encuestas_salida_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "encuestas_salida" ADD CONSTRAINT "encuestas_salida_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "encuestas_salida" ADD CONSTRAINT "encuestas_salida_cambio_estado_id_personas_cambios_estado_id_fk" FOREIGN KEY ("cambio_estado_id") REFERENCES "public"."personas_cambios_estado"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "encuestas_salida" ADD CONSTRAINT "encuestas_salida_equipo_id_equipos_id_fk" FOREIGN KEY ("equipo_id") REFERENCES "public"."equipos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "encuestas_salida" ADD CONSTRAINT "encuestas_salida_sede_id_sedes_id_fk" FOREIGN KEY ("sede_id") REFERENCES "public"."sedes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "preguntas_familia" ADD CONSTRAINT "preguntas_familia_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "preguntas_familia" ADD CONSTRAINT "preguntas_familia_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "preguntas_familia" ADD CONSTRAINT "preguntas_familia_acudiente_usuario_id_usuarios_id_fk" FOREIGN KEY ("acudiente_usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "respuestas_familia" ADD CONSTRAINT "respuestas_familia_pregunta_id_preguntas_familia_id_fk" FOREIGN KEY ("pregunta_id") REFERENCES "public"."preguntas_familia"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "respuestas_familia" ADD CONSTRAINT "respuestas_familia_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "respuestas_familia" ADD CONSTRAINT "respuestas_familia_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seguimientos_familia" ADD CONSTRAINT "seguimientos_familia_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seguimientos_familia" ADD CONSTRAINT "seguimientos_familia_semaforo_id_semaforo_familia_id_fk" FOREIGN KEY ("semaforo_id") REFERENCES "public"."semaforo_familia"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seguimientos_familia" ADD CONSTRAINT "seguimientos_familia_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "semaforo_familia" ADD CONSTRAINT "semaforo_familia_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "semaforo_familia" ADD CONSTRAINT "semaforo_familia_acudiente_usuario_id_usuarios_id_fk" FOREIGN KEY ("acudiente_usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "semaforo_familia_historial" ADD CONSTRAINT "semaforo_familia_historial_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "semaforo_familia_historial" ADD CONSTRAINT "semaforo_familia_historial_semaforo_id_semaforo_familia_id_fk" FOREIGN KEY ("semaforo_id") REFERENCES "public"."semaforo_familia"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_actividad_familia_usuario" ON "actividad_familia" USING btree ("academia_id","usuario_id","creado_en" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_autorizaciones_acudiente_persona" ON "autorizaciones_acudiente" USING btree ("academia_id","persona_id","tipo");--> statement-breakpoint
CREATE INDEX "idx_autorizaciones_acudiente_usuario" ON "autorizaciones_acudiente" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "idx_encuestas_salida_academia" ON "encuestas_salida" USING btree ("academia_id","creado_en" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_preguntas_familia_clave" ON "preguntas_familia" USING btree ("academia_id","clave_familia","creado_en" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_preguntas_familia_persona_tipo" ON "preguntas_familia" USING btree ("academia_id","persona_id","tipo","creado_en" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "preguntas_familia_referencia_key" ON "preguntas_familia" USING btree ("persona_id","tipo","referencia_id") WHERE referencia_id is not null;--> statement-breakpoint
CREATE INDEX "idx_respuestas_familia_persona" ON "respuestas_familia" USING btree ("academia_id","persona_id","respondida_en" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_respuestas_familia_academia" ON "respuestas_familia" USING btree ("academia_id","respondida_en" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_seguimientos_familia_semaforo" ON "seguimientos_familia" USING btree ("semaforo_id","creado_en" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_seguimientos_familia_academia" ON "seguimientos_familia" USING btree ("academia_id","creado_en" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_semaforo_familia_academia_color" ON "semaforo_familia" USING btree ("academia_id","color","score" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_semaforo_historial_academia_fecha" ON "semaforo_familia_historial" USING btree ("academia_id","fecha" DESC NULLS LAST);
-- Coherente con C10: RLS activo sin policies, solo el backend accede.
ALTER TABLE "actividad_familia" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "autorizaciones_acudiente" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "configuracion_retencion" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "encuestas_salida" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "preguntas_familia" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "respuestas_familia" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "seguimientos_familia" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "semaforo_familia" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "semaforo_familia_historial" ENABLE ROW LEVEL SECURITY;
