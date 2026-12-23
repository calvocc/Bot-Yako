CREATE TYPE "public"."tipo_aviso_staff" AS ENUM('denuncia', 'partido_abierto', 'familias_rojo', 'solicitud_datos', 'invitacion', 'partido', 'dia', 'torneo_calendario', 'torneo_cambio', 'torneo_resultado', 'acudiente', 'personal', 'cartera', 'factura', 'solo_lectura', 'pago');--> statement-breakpoint
CREATE TABLE "avisos_staff" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"academia_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"tipo" "tipo_aviso_staff" NOT NULL,
	"referencia" text NOT NULL,
	"equipo_id" uuid,
	"fecha" date NOT NULL,
	"datos" jsonb,
	"urgente" boolean DEFAULT false NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"visto_en" timestamp with time zone,
	"enviar_desde" timestamp with time zone,
	"intentos" smallint DEFAULT 0 NOT NULL,
	"enviado_en" timestamp with time zone,
	"mensaje_id" text,
	"texto_hash" text
);
--> statement-breakpoint
CREATE TABLE "avisos_staff_preferencias" (
	"usuario_id" uuid NOT NULL,
	"academia_id" uuid NOT NULL,
	"apagados" text[] DEFAULT '{}'::text[] NOT NULL,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "avisos_staff_preferencias_usuario_id_academia_id_pk" PRIMARY KEY("usuario_id","academia_id")
);
--> statement-breakpoint
ALTER TABLE "avisos_staff" ADD CONSTRAINT "avisos_staff_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "avisos_staff" ADD CONSTRAINT "avisos_staff_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "avisos_staff" ADD CONSTRAINT "avisos_staff_equipo_id_equipos_id_fk" FOREIGN KEY ("equipo_id") REFERENCES "public"."equipos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "avisos_staff_preferencias" ADD CONSTRAINT "avisos_staff_preferencias_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "avisos_staff_preferencias" ADD CONSTRAINT "avisos_staff_preferencias_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_avisos_staff_novedad" ON "avisos_staff" USING btree ("usuario_id","academia_id","tipo","referencia");--> statement-breakpoint
CREATE INDEX "idx_avisos_staff_usuario" ON "avisos_staff" USING btree ("usuario_id","academia_id","creado_en" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_avisos_staff_academia" ON "avisos_staff" USING btree ("academia_id");--> statement-breakpoint
CREATE INDEX "idx_avisos_staff_equipo" ON "avisos_staff" USING btree ("equipo_id");--> statement-breakpoint
CREATE INDEX "idx_avisos_staff_por_enviar" ON "avisos_staff" USING btree ("enviar_desde") WHERE "avisos_staff"."enviar_desde" is not null;--> statement-breakpoint
CREATE INDEX "idx_avisos_staff_preferencias_academia" ON "avisos_staff_preferencias" USING btree ("academia_id");--> statement-breakpoint
ALTER TABLE "avisos_staff" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "avisos_staff_preferencias" ENABLE ROW LEVEL SECURITY;
