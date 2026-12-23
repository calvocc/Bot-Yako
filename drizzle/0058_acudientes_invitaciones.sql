CREATE TABLE "acudientes_invitaciones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"acudiente_id" uuid NOT NULL,
	"token" text NOT NULL,
	"codigo" text NOT NULL,
	"expira_en" timestamp with time zone NOT NULL,
	"canjeada_en" timestamp with time zone,
	"revocada_en" timestamp with time zone,
	"rechazada_en" timestamp with time zone,
	"creado_por" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "acudientes_invitaciones_token_unique" UNIQUE("token"),
	CONSTRAINT "acudientes_invitaciones_codigo_unique" UNIQUE("codigo")
);
--> statement-breakpoint
ALTER TABLE "acudientes_invitaciones" ADD CONSTRAINT "acudientes_invitaciones_acudiente_id_acudientes_contacto_id_fk" FOREIGN KEY ("acudiente_id") REFERENCES "public"."acudientes_contacto"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acudientes_invitaciones" ADD CONSTRAINT "acudientes_invitaciones_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_acudientes_invitaciones_acudiente" ON "acudientes_invitaciones" USING btree ("acudiente_id","creado_en" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "uq_acudientes_invitaciones_abierta" ON "acudientes_invitaciones" USING btree ("acudiente_id") WHERE canjeada_en is null and revocada_en is null;--> statement-breakpoint
ALTER TABLE "acudientes_invitaciones" ENABLE ROW LEVEL SECURITY;
