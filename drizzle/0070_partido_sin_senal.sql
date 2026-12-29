CREATE TABLE "eventos_repetidos" (
	"evento_id" uuid PRIMARY KEY NOT NULL,
	"repetido_de" uuid NOT NULL,
	"estado" text NOT NULL,
	"decidido_por" uuid,
	"decidido_en" timestamp with time zone,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "eventos_repetidos_estado_check" CHECK ("eventos_repetidos"."estado" in ('unido', 'duda', 'distinto')),
	CONSTRAINT "eventos_repetidos_otro_check" CHECK ("eventos_repetidos"."evento_id" <> "eventos_repetidos"."repetido_de")
);
--> statement-breakpoint
ALTER TABLE "eventos_repetidos" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "terminos_aceptados" (
	"academia_id" uuid NOT NULL,
	"version" text NOT NULL,
	"usuario_id" uuid,
	"aceptado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "terminos_aceptados_academia_id_version_pk" PRIMARY KEY("academia_id","version")
);
--> statement-breakpoint
ALTER TABLE "terminos_aceptados" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "eventos_repetidos" ADD CONSTRAINT "eventos_repetidos_evento_id_eventos_id_fk" FOREIGN KEY ("evento_id") REFERENCES "public"."eventos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eventos_repetidos" ADD CONSTRAINT "eventos_repetidos_repetido_de_eventos_id_fk" FOREIGN KEY ("repetido_de") REFERENCES "public"."eventos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eventos_repetidos" ADD CONSTRAINT "eventos_repetidos_decidido_por_usuarios_id_fk" FOREIGN KEY ("decidido_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "terminos_aceptados" ADD CONSTRAINT "terminos_aceptados_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "terminos_aceptados" ADD CONSTRAINT "terminos_aceptados_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_eventos_repetidos_de" ON "eventos_repetidos" USING btree ("repetido_de");