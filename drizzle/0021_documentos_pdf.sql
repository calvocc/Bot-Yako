CREATE TABLE "documentos_pdf" (
	"id" text PRIMARY KEY NOT NULL,
	"contenido" jsonb NOT NULL,
	"expira_en" timestamp with time zone NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "idx_documentos_pdf_expiracion" ON "documentos_pdf" USING btree ("expira_en");--> statement-breakpoint
-- Coherente con C10: RLS activo sin policies deja la tabla inaccesible para
-- cualquiera que no sea el backend (que es su dueño y por eso no queda sujeto).
ALTER TABLE "documentos_pdf" ENABLE ROW LEVEL SECURITY;
