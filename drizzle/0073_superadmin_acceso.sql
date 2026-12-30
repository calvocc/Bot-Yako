CREATE TABLE "admin_cambios" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"usuario_id" uuid,
	"accion" text NOT NULL,
	"entidad" text NOT NULL,
	"entidad_id" uuid,
	"resumen" text NOT NULL,
	"detalle" jsonb,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "admin_cambios" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "superadmins" (
	"usuario_id" uuid PRIMARY KEY NOT NULL,
	"agregado_por" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"revocado_en" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "superadmins" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sesiones" ADD COLUMN "con_passkey" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "admin_cambios" ADD CONSTRAINT "admin_cambios_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "superadmins" ADD CONSTRAINT "superadmins_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "superadmins" ADD CONSTRAINT "superadmins_agregado_por_usuarios_id_fk" FOREIGN KEY ("agregado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_admin_cambios_fecha" ON "admin_cambios" USING btree ("creado_en" DESC NULLS LAST);