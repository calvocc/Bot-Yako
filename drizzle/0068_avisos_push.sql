CREATE TABLE "avisos_canales" (
	"usuario_id" uuid PRIMARY KEY NOT NULL,
	"yako" boolean DEFAULT true NOT NULL,
	"telegram" boolean,
	"telegram_staff" boolean,
	"cobros" boolean DEFAULT true NOT NULL,
	"comunicados" boolean DEFAULT true NOT NULL,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "push_dispositivos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"usuario_id" uuid,
	"persona_id" uuid,
	"sesion_id" uuid,
	"acceso_id" uuid,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"nombre" text NOT NULL,
	"instalada" boolean DEFAULT false NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "push_dispositivos_endpoint_unique" UNIQUE("endpoint"),
	CONSTRAINT "push_dispositivos_dueno_check" CHECK (("push_dispositivos"."usuario_id" is not null and "push_dispositivos"."sesion_id" is not null and "push_dispositivos"."persona_id" is null and "push_dispositivos"."acceso_id" is null)
        or ("push_dispositivos"."persona_id" is not null and "push_dispositivos"."acceso_id" is not null and "push_dispositivos"."usuario_id" is null and "push_dispositivos"."sesion_id" is null))
);
--> statement-breakpoint
CREATE TABLE "push_envios" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"usuario_id" uuid,
	"persona_id" uuid,
	"tipo" text NOT NULL,
	"referencia" text NOT NULL,
	"texto" text,
	"urgente" boolean DEFAULT false NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"enviar_desde" timestamp with time zone,
	"intentos" smallint DEFAULT 0 NOT NULL,
	"enviado_en" timestamp with time zone,
	"texto_hash" text,
	CONSTRAINT "push_envios_destino_check" CHECK (num_nonnulls("push_envios"."usuario_id", "push_envios"."persona_id") = 1)
);
--> statement-breakpoint
ALTER TABLE "avisos_canales" ADD CONSTRAINT "avisos_canales_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_dispositivos" ADD CONSTRAINT "push_dispositivos_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_dispositivos" ADD CONSTRAINT "push_dispositivos_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_dispositivos" ADD CONSTRAINT "push_dispositivos_sesion_id_sesiones_id_fk" FOREIGN KEY ("sesion_id") REFERENCES "public"."sesiones"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_dispositivos" ADD CONSTRAINT "push_dispositivos_acceso_id_accesos_jugador_id_fk" FOREIGN KEY ("acceso_id") REFERENCES "public"."accesos_jugador"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_envios" ADD CONSTRAINT "push_envios_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_envios" ADD CONSTRAINT "push_envios_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_push_dispositivos_usuario" ON "push_dispositivos" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "idx_push_dispositivos_persona" ON "push_dispositivos" USING btree ("persona_id");--> statement-breakpoint
CREATE INDEX "idx_push_dispositivos_sesion" ON "push_dispositivos" USING btree ("sesion_id");--> statement-breakpoint
CREATE INDEX "idx_push_dispositivos_acceso" ON "push_dispositivos" USING btree ("acceso_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_push_envios_usuario" ON "push_envios" USING btree ("usuario_id","tipo","referencia") WHERE usuario_id is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_push_envios_persona" ON "push_envios" USING btree ("persona_id","tipo","referencia") WHERE persona_id is not null;--> statement-breakpoint
CREATE INDEX "idx_push_envios_por_enviar" ON "push_envios" USING btree ("enviar_desde") WHERE "push_envios"."enviar_desde" is not null;--> statement-breakpoint
CREATE INDEX "idx_push_envios_creado" ON "push_envios" USING btree ("creado_en");--> statement-breakpoint
ALTER TABLE "avisos_canales" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "push_dispositivos" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "push_envios" ENABLE ROW LEVEL SECURITY;
