ALTER TYPE "public"."tipo_autorizacion_acudiente" ADD VALUE 'nombre_en_equipo';--> statement-breakpoint
CREATE TABLE "configuracion_insignias" (
	"academia_id" uuid PRIMARY KEY NOT NULL,
	"ranking_activo" boolean DEFAULT true NOT NULL,
	"pct_plata" smallint DEFAULT 15 NOT NULL,
	"pct_oro" smallint DEFAULT 35 NOT NULL,
	"pct_platino" smallint DEFAULT 55 NOT NULL,
	"pct_diamante" smallint DEFAULT 75 NOT NULL,
	"actualizado_por" uuid,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "configuracion_insignias_umbrales_check" CHECK ("configuracion_insignias"."pct_plata" >= 1 and "configuracion_insignias"."pct_plata" < "configuracion_insignias"."pct_oro" and "configuracion_insignias"."pct_oro" < "configuracion_insignias"."pct_platino" and "configuracion_insignias"."pct_platino" < "configuracion_insignias"."pct_diamante" and "configuracion_insignias"."pct_diamante" <= 100)
);
--> statement-breakpoint
CREATE TABLE "insignias_logros" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"jugador_id" uuid NOT NULL,
	"temporada" smallint NOT NULL,
	"logro" text NOT NULL,
	"fecha" date NOT NULL,
	"partido_id" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "insignias_logros_jugador_key" UNIQUE("jugador_id","temporada","logro")
);
--> statement-breakpoint
CREATE TABLE "insignias_niveles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"jugador_id" uuid NOT NULL,
	"temporada" smallint NOT NULL,
	"nivel" smallint NOT NULL,
	"alcanzado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "insignias_niveles_jugador_key" UNIQUE("jugador_id","temporada","nivel"),
	CONSTRAINT "insignias_niveles_nivel_check" CHECK ("insignias_niveles"."nivel" between 1 and 5)
);
--> statement-breakpoint
ALTER TABLE "configuracion_insignias" ADD CONSTRAINT "configuracion_insignias_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "configuracion_insignias" ADD CONSTRAINT "configuracion_insignias_actualizado_por_usuarios_id_fk" FOREIGN KEY ("actualizado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insignias_logros" ADD CONSTRAINT "insignias_logros_jugador_id_jugadores_id_fk" FOREIGN KEY ("jugador_id") REFERENCES "public"."jugadores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insignias_logros" ADD CONSTRAINT "insignias_logros_partido_id_partidos_id_fk" FOREIGN KEY ("partido_id") REFERENCES "public"."partidos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insignias_niveles" ADD CONSTRAINT "insignias_niveles_jugador_id_jugadores_id_fk" FOREIGN KEY ("jugador_id") REFERENCES "public"."jugadores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_insignias_logros_partido" ON "insignias_logros" USING btree ("partido_id");--> statement-breakpoint
ALTER TABLE "configuracion_insignias" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "insignias_logros" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "insignias_niveles" ENABLE ROW LEVEL SECURITY;
