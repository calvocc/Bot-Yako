CREATE TYPE "public"."estado_fase_torneo" AS ENUM('borrador', 'publicada', 'en_curso', 'cerrada');--> statement-breakpoint
CREATE TYPE "public"."estado_inscripcion_torneo" AS ENUM('pendiente', 'confirmada', 'no_participa', 'retirada', 'descalificada');--> statement-breakpoint
CREATE TYPE "public"."estado_invitacion_torneo" AS ENUM('enviada', 'vista', 'aceptada', 'rechazada');--> statement-breakpoint
CREATE TYPE "public"."estado_organizador" AS ENUM('activo', 'solo_lectura');--> statement-breakpoint
CREATE TYPE "public"."estado_partido_torneo" AS ENUM('pendiente_equipos', 'programado', 'por_aprobar', 'en_reclamo', 'confirmado', 'walkover');--> statement-breakpoint
CREATE TYPE "public"."estado_referido_torneo" AS ENUM('invitada', 'activada');--> statement-breakpoint
CREATE TYPE "public"."estado_torneo" AS ENUM('borrador', 'inscripcion', 'en_curso', 'finalizado', 'cancelado');--> statement-breakpoint
CREATE TYPE "public"."fuente_planilla_torneo" AS ENUM('local', 'visitante', 'planillero');--> statement-breakpoint
CREATE TYPE "public"."origen_inscripcion_torneo" AS ENUM('invitacion', 'enlace_abierto');--> statement-breakpoint
CREATE TYPE "public"."proposito_codigo_torneo" AS ENUM('equipo', 'staff', 'planillero');--> statement-breakpoint
CREATE TYPE "public"."rol_torneo" AS ENUM('planillero', 'staff');--> statement-breakpoint
CREATE TYPE "public"."tipo_fase_torneo" AS ENUM('grupos', 'llaves');--> statement-breakpoint
CREATE TABLE "organizadores" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"nombre" text NOT NULL,
	"celular" text,
	"correo" text,
	"estado" "estado_organizador" DEFAULT 'activo' NOT NULL,
	"creditos" integer DEFAULT 0 NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "torneo_categorias" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"torneo_id" uuid NOT NULL,
	"nombre" text NOT NULL,
	"anio_nacimiento_desde" smallint,
	"anio_nacimiento_hasta" smallint,
	"cupo" smallint,
	"valor_inscripcion" integer DEFAULT 0 NOT NULL,
	"cantidad_tiempos" smallint DEFAULT 2 NOT NULL,
	"minutos_por_tiempo" smallint DEFAULT 20 NOT NULL,
	"paso_actual" smallint DEFAULT 1 NOT NULL,
	"inscripcion_cerrada" boolean DEFAULT false NOT NULL,
	"solo_al_dia" boolean DEFAULT false NOT NULL,
	"orden" smallint DEFAULT 0 NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "torneo_categorias_torneo_nombre_key" UNIQUE("torneo_id","nombre"),
	CONSTRAINT "torneo_categorias_paso_check" CHECK ("torneo_categorias"."paso_actual" between 1 and 4),
	CONSTRAINT "torneo_categorias_cupo_check" CHECK ("torneo_categorias"."cupo" is null or "torneo_categorias"."cupo" between 2 and 256),
	CONSTRAINT "torneo_categorias_valor_check" CHECK ("torneo_categorias"."valor_inscripcion" >= 0),
	CONSTRAINT "torneo_categorias_tiempos_check" CHECK ("torneo_categorias"."cantidad_tiempos" between 1 and 6),
	CONSTRAINT "torneo_categorias_minutos_check" CHECK ("torneo_categorias"."minutos_por_tiempo" between 1 and 60)
);
--> statement-breakpoint
CREATE TABLE "torneo_codigos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"torneo_id" uuid NOT NULL,
	"codigo" text NOT NULL,
	"proposito" "proposito_codigo_torneo" NOT NULL,
	"categoria_id" uuid,
	"usos_maximos" smallint DEFAULT 1 NOT NULL,
	"creado_por" uuid NOT NULL,
	"expira_en" timestamp with time zone,
	"revocado_en" timestamp with time zone,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "torneo_codigos_codigo_unique" UNIQUE("codigo"),
	CONSTRAINT "torneo_codigos_usos_maximos_check" CHECK ("torneo_codigos"."usos_maximos" between 1 and 500)
);
--> statement-breakpoint
CREATE TABLE "torneo_codigos_canjes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"codigo_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"equipo_id" uuid,
	"canjeado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "torneo_fases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"categoria_id" uuid NOT NULL,
	"orden" smallint NOT NULL,
	"tipo" "tipo_fase_torneo" NOT NULL,
	"copa_orden" smallint,
	"copa_nombre" text,
	"config" jsonb NOT NULL,
	"estado" "estado_fase_torneo" DEFAULT 'borrador' NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "torneo_fases_categoria_orden_key" UNIQUE("categoria_id","orden"),
	CONSTRAINT "torneo_fases_copa_check" CHECK ("torneo_fases"."tipo" = 'llaves' or ("torneo_fases"."copa_orden" is null and "torneo_fases"."copa_nombre" is null))
);
--> statement-breakpoint
CREATE TABLE "torneo_grupos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"fase_id" uuid NOT NULL,
	"nombre" text NOT NULL,
	"orden" smallint NOT NULL,
	CONSTRAINT "torneo_grupos_fase_orden_key" UNIQUE("fase_id","orden")
);
--> statement-breakpoint
CREATE TABLE "torneo_grupos_equipos" (
	"grupo_id" uuid NOT NULL,
	"inscripcion_id" uuid NOT NULL,
	"orden" smallint NOT NULL,
	CONSTRAINT "torneo_grupos_equipos_grupo_id_inscripcion_id_pk" PRIMARY KEY("grupo_id","inscripcion_id")
);
--> statement-breakpoint
CREATE TABLE "torneo_inscripciones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"categoria_id" uuid NOT NULL,
	"invitacion_id" uuid,
	"nombre_equipo" text NOT NULL,
	"academia_id" uuid,
	"equipo_id" uuid,
	"origen" "origen_inscripcion_torneo" NOT NULL,
	"estado" "estado_inscripcion_torneo" DEFAULT 'pendiente' NOT NULL,
	"siembra" smallint,
	"valor_inscripcion" integer DEFAULT 0 NOT NULL,
	"confirmada_por" uuid,
	"confirmada_en" timestamp with time zone,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "torneo_inscripciones_valor_check" CHECK ("torneo_inscripciones"."valor_inscripcion" >= 0)
);
--> statement-breakpoint
CREATE TABLE "torneo_inscripciones_pagos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"inscripcion_id" uuid NOT NULL,
	"valor" integer NOT NULL,
	"medio" "medio_pago_familia" NOT NULL,
	"nota" text,
	"pagado_en" date NOT NULL,
	"registrado_por" uuid NOT NULL,
	"anulado_en" timestamp with time zone,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "torneo_inscripciones_pagos_valor_check" CHECK ("torneo_inscripciones_pagos"."valor" > 0)
);
--> statement-breakpoint
CREATE TABLE "torneo_invitaciones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"torneo_id" uuid NOT NULL,
	"nombre_equipo" text NOT NULL,
	"academia_id" uuid,
	"contacto_nombre" text,
	"contacto_celular" text,
	"contacto_correo" text,
	"token" text NOT NULL,
	"estado" "estado_invitacion_torneo" DEFAULT 'enviada' NOT NULL,
	"vista_en" timestamp with time zone,
	"respondida_en" timestamp with time zone,
	"creado_por" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "torneo_invitaciones_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "torneo_partidos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"fase_id" uuid NOT NULL,
	"grupo_id" uuid,
	"ronda" smallint NOT NULL,
	"numero" smallint NOT NULL,
	"fecha" date,
	"hora" time,
	"cancha_id" uuid,
	"local_id" uuid,
	"visitante_id" uuid,
	"siguiente_partido_id" uuid,
	"siguiente_lado" text,
	"estado" "estado_partido_torneo" DEFAULT 'pendiente_equipos' NOT NULL,
	"goles_local" smallint,
	"goles_visitante" smallint,
	"penales_local" smallint,
	"penales_visitante" smallint,
	"aprobado_por" uuid,
	"aprobado_en" timestamp with time zone,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "torneo_partidos_fase_numero_key" UNIQUE("fase_id","numero"),
	CONSTRAINT "torneo_partidos_aprobado_check" CHECK ("torneo_partidos"."estado" not in ('confirmado', 'walkover') or "torneo_partidos"."aprobado_por" is not null),
	CONSTRAINT "torneo_partidos_lado_check" CHECK ("torneo_partidos"."siguiente_lado" is null or "torneo_partidos"."siguiente_lado" in ('local', 'visitante')),
	CONSTRAINT "torneo_partidos_goles_check" CHECK (coalesce("torneo_partidos"."goles_local", 0) >= 0 and coalesce("torneo_partidos"."goles_visitante", 0) >= 0)
);
--> statement-breakpoint
CREATE TABLE "torneo_planillas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"torneo_partido_id" uuid NOT NULL,
	"fuente" "fuente_planilla_torneo" NOT NULL,
	"partido_id" uuid,
	"goles_local" smallint,
	"goles_visitante" smallint,
	"eventos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"cerrada_en" timestamp with time zone,
	"creado_por" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "torneo_planillas_partido_fuente_key" UNIQUE("torneo_partido_id","fuente")
);
--> statement-breakpoint
CREATE TABLE "torneo_plantillas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"academia_id" uuid,
	"organizador_id" uuid,
	"nombre" text NOT NULL,
	"config" jsonb NOT NULL,
	"veces_usada" integer DEFAULT 0 NOT NULL,
	"creado_por" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "torneo_plantillas_un_dueno_check" CHECK (num_nonnulls("torneo_plantillas"."academia_id", "torneo_plantillas"."organizador_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "torneo_referidos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"torneo_id" uuid NOT NULL,
	"academia_id" uuid NOT NULL,
	"estado" "estado_referido_torneo" DEFAULT 'invitada' NOT NULL,
	"activada_en" timestamp with time zone,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "torneo_referidos_academia_id_unique" UNIQUE("academia_id")
);
--> statement-breakpoint
CREATE TABLE "torneo_sedes_canchas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"torneo_id" uuid NOT NULL,
	"sede" text NOT NULL,
	"direccion" text,
	"cancha" text NOT NULL,
	"disponibilidad" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"orden" smallint DEFAULT 0 NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "torneo_sedes_canchas_key" UNIQUE("torneo_id","sede","cancha")
);
--> statement-breakpoint
CREATE TABLE "torneos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"nombre" text NOT NULL,
	"descripcion" text,
	"academia_organizadora_id" uuid,
	"organizador_id" uuid,
	"fecha_inicio" date,
	"fecha_fin" date,
	"reglamento" text,
	"premiacion" text,
	"instrucciones_pago" text,
	"inscripcion_abierta" boolean DEFAULT false NOT NULL,
	"copiado_de_torneo_id" uuid,
	"estado" "estado_torneo" DEFAULT 'borrador' NOT NULL,
	"slug_publico" text NOT NULL,
	"pagina_publica" boolean DEFAULT true NOT NULL,
	"creado_por" uuid NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "torneos_slug_publico_unique" UNIQUE("slug_publico"),
	CONSTRAINT "torneos_un_organizador_check" CHECK (num_nonnulls("torneos"."academia_organizadora_id", "torneos"."organizador_id") = 1),
	CONSTRAINT "torneos_fechas_check" CHECK ("torneos"."fecha_fin" is null or "torneos"."fecha_inicio" is null or "torneos"."fecha_fin" >= "torneos"."fecha_inicio")
);
--> statement-breakpoint
CREATE TABLE "usuarios_organizadores" (
	"usuario_id" uuid NOT NULL,
	"organizador_id" uuid NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "usuarios_organizadores_usuario_id_organizador_id_pk" PRIMARY KEY("usuario_id","organizador_id")
);
--> statement-breakpoint
CREATE TABLE "usuarios_torneos" (
	"usuario_id" uuid NOT NULL,
	"torneo_id" uuid NOT NULL,
	"rol" "rol_torneo" NOT NULL,
	"cancha_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "usuarios_torneos_usuario_id_torneo_id_pk" PRIMARY KEY("usuario_id","torneo_id")
);
--> statement-breakpoint
ALTER TABLE "partidos" ADD COLUMN "torneo_partido_id" uuid;--> statement-breakpoint
ALTER TABLE "partidos" ADD COLUMN "equipo_rival_id" uuid;--> statement-breakpoint
ALTER TABLE "torneo_categorias" ADD CONSTRAINT "torneo_categorias_torneo_id_torneos_id_fk" FOREIGN KEY ("torneo_id") REFERENCES "public"."torneos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_codigos" ADD CONSTRAINT "torneo_codigos_torneo_id_torneos_id_fk" FOREIGN KEY ("torneo_id") REFERENCES "public"."torneos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_codigos" ADD CONSTRAINT "torneo_codigos_categoria_id_torneo_categorias_id_fk" FOREIGN KEY ("categoria_id") REFERENCES "public"."torneo_categorias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_codigos" ADD CONSTRAINT "torneo_codigos_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_codigos_canjes" ADD CONSTRAINT "torneo_codigos_canjes_codigo_id_torneo_codigos_id_fk" FOREIGN KEY ("codigo_id") REFERENCES "public"."torneo_codigos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_codigos_canjes" ADD CONSTRAINT "torneo_codigos_canjes_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_codigos_canjes" ADD CONSTRAINT "torneo_codigos_canjes_equipo_id_equipos_id_fk" FOREIGN KEY ("equipo_id") REFERENCES "public"."equipos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_fases" ADD CONSTRAINT "torneo_fases_categoria_id_torneo_categorias_id_fk" FOREIGN KEY ("categoria_id") REFERENCES "public"."torneo_categorias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_grupos" ADD CONSTRAINT "torneo_grupos_fase_id_torneo_fases_id_fk" FOREIGN KEY ("fase_id") REFERENCES "public"."torneo_fases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_grupos_equipos" ADD CONSTRAINT "torneo_grupos_equipos_grupo_id_torneo_grupos_id_fk" FOREIGN KEY ("grupo_id") REFERENCES "public"."torneo_grupos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_grupos_equipos" ADD CONSTRAINT "torneo_grupos_equipos_inscripcion_id_torneo_inscripciones_id_fk" FOREIGN KEY ("inscripcion_id") REFERENCES "public"."torneo_inscripciones"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_inscripciones" ADD CONSTRAINT "torneo_inscripciones_categoria_id_torneo_categorias_id_fk" FOREIGN KEY ("categoria_id") REFERENCES "public"."torneo_categorias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_inscripciones" ADD CONSTRAINT "torneo_inscripciones_invitacion_id_torneo_invitaciones_id_fk" FOREIGN KEY ("invitacion_id") REFERENCES "public"."torneo_invitaciones"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_inscripciones" ADD CONSTRAINT "torneo_inscripciones_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_inscripciones" ADD CONSTRAINT "torneo_inscripciones_equipo_id_equipos_id_fk" FOREIGN KEY ("equipo_id") REFERENCES "public"."equipos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_inscripciones" ADD CONSTRAINT "torneo_inscripciones_confirmada_por_usuarios_id_fk" FOREIGN KEY ("confirmada_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_inscripciones_pagos" ADD CONSTRAINT "torneo_inscripciones_pagos_inscripcion_id_torneo_inscripciones_id_fk" FOREIGN KEY ("inscripcion_id") REFERENCES "public"."torneo_inscripciones"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_inscripciones_pagos" ADD CONSTRAINT "torneo_inscripciones_pagos_registrado_por_usuarios_id_fk" FOREIGN KEY ("registrado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_invitaciones" ADD CONSTRAINT "torneo_invitaciones_torneo_id_torneos_id_fk" FOREIGN KEY ("torneo_id") REFERENCES "public"."torneos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_invitaciones" ADD CONSTRAINT "torneo_invitaciones_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_invitaciones" ADD CONSTRAINT "torneo_invitaciones_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_partidos" ADD CONSTRAINT "torneo_partidos_fase_id_torneo_fases_id_fk" FOREIGN KEY ("fase_id") REFERENCES "public"."torneo_fases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_partidos" ADD CONSTRAINT "torneo_partidos_grupo_id_torneo_grupos_id_fk" FOREIGN KEY ("grupo_id") REFERENCES "public"."torneo_grupos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_partidos" ADD CONSTRAINT "torneo_partidos_cancha_id_torneo_sedes_canchas_id_fk" FOREIGN KEY ("cancha_id") REFERENCES "public"."torneo_sedes_canchas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_partidos" ADD CONSTRAINT "torneo_partidos_local_id_torneo_inscripciones_id_fk" FOREIGN KEY ("local_id") REFERENCES "public"."torneo_inscripciones"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_partidos" ADD CONSTRAINT "torneo_partidos_visitante_id_torneo_inscripciones_id_fk" FOREIGN KEY ("visitante_id") REFERENCES "public"."torneo_inscripciones"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_partidos" ADD CONSTRAINT "torneo_partidos_siguiente_partido_id_torneo_partidos_id_fk" FOREIGN KEY ("siguiente_partido_id") REFERENCES "public"."torneo_partidos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_partidos" ADD CONSTRAINT "torneo_partidos_aprobado_por_usuarios_id_fk" FOREIGN KEY ("aprobado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_planillas" ADD CONSTRAINT "torneo_planillas_torneo_partido_id_torneo_partidos_id_fk" FOREIGN KEY ("torneo_partido_id") REFERENCES "public"."torneo_partidos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_planillas" ADD CONSTRAINT "torneo_planillas_partido_id_partidos_id_fk" FOREIGN KEY ("partido_id") REFERENCES "public"."partidos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_planillas" ADD CONSTRAINT "torneo_planillas_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_plantillas" ADD CONSTRAINT "torneo_plantillas_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_plantillas" ADD CONSTRAINT "torneo_plantillas_organizador_id_organizadores_id_fk" FOREIGN KEY ("organizador_id") REFERENCES "public"."organizadores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_plantillas" ADD CONSTRAINT "torneo_plantillas_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_referidos" ADD CONSTRAINT "torneo_referidos_torneo_id_torneos_id_fk" FOREIGN KEY ("torneo_id") REFERENCES "public"."torneos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_referidos" ADD CONSTRAINT "torneo_referidos_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneo_sedes_canchas" ADD CONSTRAINT "torneo_sedes_canchas_torneo_id_torneos_id_fk" FOREIGN KEY ("torneo_id") REFERENCES "public"."torneos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneos" ADD CONSTRAINT "torneos_academia_organizadora_id_academias_id_fk" FOREIGN KEY ("academia_organizadora_id") REFERENCES "public"."academias"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneos" ADD CONSTRAINT "torneos_organizador_id_organizadores_id_fk" FOREIGN KEY ("organizador_id") REFERENCES "public"."organizadores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneos" ADD CONSTRAINT "torneos_copiado_de_torneo_id_torneos_id_fk" FOREIGN KEY ("copiado_de_torneo_id") REFERENCES "public"."torneos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "torneos" ADD CONSTRAINT "torneos_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usuarios_organizadores" ADD CONSTRAINT "usuarios_organizadores_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usuarios_organizadores" ADD CONSTRAINT "usuarios_organizadores_organizador_id_organizadores_id_fk" FOREIGN KEY ("organizador_id") REFERENCES "public"."organizadores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usuarios_torneos" ADD CONSTRAINT "usuarios_torneos_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usuarios_torneos" ADD CONSTRAINT "usuarios_torneos_torneo_id_torneos_id_fk" FOREIGN KEY ("torneo_id") REFERENCES "public"."torneos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_torneo_codigos_torneo" ON "torneo_codigos" USING btree ("torneo_id","proposito");--> statement-breakpoint
CREATE UNIQUE INDEX "torneo_codigos_canjes_usuario_key" ON "torneo_codigos_canjes" USING btree ("codigo_id","usuario_id") WHERE "torneo_codigos_canjes"."equipo_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "torneo_codigos_canjes_equipo_key" ON "torneo_codigos_canjes" USING btree ("codigo_id","equipo_id") WHERE "torneo_codigos_canjes"."equipo_id" is not null;--> statement-breakpoint
CREATE INDEX "idx_torneo_grupos_equipos_inscripcion" ON "torneo_grupos_equipos" USING btree ("inscripcion_id");--> statement-breakpoint
CREATE INDEX "idx_torneo_inscripciones_categoria" ON "torneo_inscripciones" USING btree ("categoria_id","estado");--> statement-breakpoint
CREATE INDEX "idx_torneo_inscripciones_invitacion" ON "torneo_inscripciones" USING btree ("invitacion_id");--> statement-breakpoint
CREATE UNIQUE INDEX "torneo_inscripciones_categoria_equipo_key" ON "torneo_inscripciones" USING btree ("categoria_id","equipo_id") WHERE "torneo_inscripciones"."equipo_id" is not null;--> statement-breakpoint
CREATE INDEX "idx_torneo_inscripciones_pagos_inscripcion" ON "torneo_inscripciones_pagos" USING btree ("inscripcion_id");--> statement-breakpoint
CREATE INDEX "idx_torneo_invitaciones_torneo" ON "torneo_invitaciones" USING btree ("torneo_id");--> statement-breakpoint
CREATE INDEX "idx_torneo_partidos_fase" ON "torneo_partidos" USING btree ("fase_id","ronda");--> statement-breakpoint
CREATE INDEX "idx_torneo_partidos_estado" ON "torneo_partidos" USING btree ("estado");--> statement-breakpoint
CREATE INDEX "idx_torneo_plantillas_academia" ON "torneo_plantillas" USING btree ("academia_id");--> statement-breakpoint
CREATE INDEX "idx_torneo_plantillas_organizador" ON "torneo_plantillas" USING btree ("organizador_id");--> statement-breakpoint
CREATE INDEX "idx_torneo_referidos_torneo" ON "torneo_referidos" USING btree ("torneo_id");--> statement-breakpoint
CREATE INDEX "idx_torneos_academia" ON "torneos" USING btree ("academia_organizadora_id");--> statement-breakpoint
CREATE INDEX "idx_torneos_organizador" ON "torneos" USING btree ("organizador_id");--> statement-breakpoint
CREATE INDEX "idx_usuarios_organizadores_organizador" ON "usuarios_organizadores" USING btree ("organizador_id");--> statement-breakpoint
CREATE INDEX "idx_usuarios_torneos_torneo" ON "usuarios_torneos" USING btree ("torneo_id");--> statement-breakpoint
ALTER TABLE "partidos" ADD CONSTRAINT "partidos_torneo_partido_id_torneo_partidos_id_fk" FOREIGN KEY ("torneo_partido_id") REFERENCES "public"."torneo_partidos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partidos" ADD CONSTRAINT "partidos_equipo_rival_id_equipos_id_fk" FOREIGN KEY ("equipo_rival_id") REFERENCES "public"."equipos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "partidos_torneo_partido_equipo_key" ON "partidos" USING btree ("torneo_partido_id","equipo_id") WHERE "partidos"."torneo_partido_id" is not null;
-- Coherente con C10: RLS activo sin policies, solo el backend accede.
ALTER TABLE "organizadores" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "torneo_categorias" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "torneo_codigos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "torneo_codigos_canjes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "torneo_fases" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "torneo_grupos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "torneo_grupos_equipos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "torneo_inscripciones" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "torneo_inscripciones_pagos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "torneo_invitaciones" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "torneo_partidos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "torneo_planillas" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "torneo_plantillas" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "torneo_referidos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "torneo_sedes_canchas" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "torneos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "usuarios_organizadores" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "usuarios_torneos" ENABLE ROW LEVEL SECURITY;
