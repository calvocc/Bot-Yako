ALTER TABLE "consultas_ia" ADD COLUMN "usuario_id" uuid;--> statement-breakpoint
ALTER TABLE "consultas_ia" ADD COLUMN "audiencia" text DEFAULT 'staff' NOT NULL;--> statement-breakpoint
ALTER TABLE "consultas_ia" ADD CONSTRAINT "consultas_ia_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_consultas_ia_usuario_fecha" ON "consultas_ia" USING btree ("usuario_id","creado_en");