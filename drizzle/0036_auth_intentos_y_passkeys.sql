CREATE TYPE "public"."estado_intento_ingreso" AS ENUM('pendiente', 'aprobado', 'rechazado', 'consumido');--> statement-breakpoint
CREATE TYPE "public"."proposito_reto_passkey" AS ENUM('registro', 'ingreso');--> statement-breakpoint
CREATE TABLE "intentos_ingreso" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"canal" "canal_mensajeria" DEFAULT 'telegram' NOT NULL,
	"codigo" text NOT NULL,
	"secreto_hash" text NOT NULL,
	"estado" "estado_intento_ingreso" DEFAULT 'pendiente' NOT NULL,
	"usuario_id" uuid,
	"identificador_origen" text,
	"dispositivo" text,
	"vence_en" timestamp with time zone NOT NULL,
	"resuelto_en" timestamp with time zone,
	"consumido_en" timestamp with time zone,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "intentos_ingreso_codigo_unique" UNIQUE("codigo"),
	CONSTRAINT "intentos_ingreso_secreto_hash_unique" UNIQUE("secreto_hash")
);
--> statement-breakpoint
CREATE TABLE "passkeys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"usuario_id" uuid NOT NULL,
	"credencial_id" text NOT NULL,
	"clave_publica" text NOT NULL,
	"contador" bigint DEFAULT 0 NOT NULL,
	"transports" text[] DEFAULT '{}'::text[] NOT NULL,
	"tipo_dispositivo" text DEFAULT 'singleDevice' NOT NULL,
	"respaldada" boolean DEFAULT false NOT NULL,
	"dispositivo" text,
	"ultimo_uso_en" timestamp with time zone,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "passkeys_credencial_id_unique" UNIQUE("credencial_id")
);
--> statement-breakpoint
CREATE TABLE "retos_passkey" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"proposito" "proposito_reto_passkey" NOT NULL,
	"usuario_id" uuid,
	"challenge" text NOT NULL,
	"vence_en" timestamp with time zone NOT NULL,
	"usado_en" timestamp with time zone,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "retos_passkey_challenge_unique" UNIQUE("challenge")
);
--> statement-breakpoint
ALTER TABLE "intentos_ingreso" ADD CONSTRAINT "intentos_ingreso_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passkeys" ADD CONSTRAINT "passkeys_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retos_passkey" ADD CONSTRAINT "retos_passkey_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_intentos_ingreso_vence" ON "intentos_ingreso" USING btree ("vence_en");--> statement-breakpoint
CREATE INDEX "idx_intentos_ingreso_usuario" ON "intentos_ingreso" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "idx_passkeys_usuario" ON "passkeys" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "idx_retos_passkey_vence" ON "retos_passkey" USING btree ("vence_en");
-- Coherente con C10: RLS activo sin policies, solo el backend accede.
ALTER TABLE "intentos_ingreso" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "passkeys" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "retos_passkey" ENABLE ROW LEVEL SECURITY;