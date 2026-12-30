CREATE TABLE "parametros_planes_familia" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"partidos_completos_gratis" smallint DEFAULT 1 NOT NULL,
	"jugador_mes" integer DEFAULT 9900 NOT NULL,
	"jugador_anio" integer DEFAULT 79900 NOT NULL,
	"equipo_mes" integer DEFAULT 19900 NOT NULL,
	"equipo_anio" integer DEFAULT 159900 NOT NULL,
	"referidos_para_mes_gratis" smallint DEFAULT 5 NOT NULL,
	"nequi_numero" text,
	"nequi_titular" text DEFAULT 'Yako' NOT NULL,
	"actualizado_por" uuid,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "parametros_planes_familia_una_fila" CHECK ("parametros_planes_familia"."id" = 1),
	CONSTRAINT "parametros_planes_familia_partidos_check" CHECK ("parametros_planes_familia"."partidos_completos_gratis" in (0, 1)),
	CONSTRAINT "parametros_planes_familia_precios_check" CHECK ("parametros_planes_familia"."jugador_mes" >= 0 and "parametros_planes_familia"."jugador_anio" >= 0 and "parametros_planes_familia"."equipo_mes" >= 0 and "parametros_planes_familia"."equipo_anio" >= 0),
	CONSTRAINT "parametros_planes_familia_referidos_check" CHECK ("parametros_planes_familia"."referidos_para_mes_gratis" between 1 and 50)
);
--> statement-breakpoint
ALTER TABLE "parametros_planes_familia" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "parametros_planes_familia" ADD CONSTRAINT "parametros_planes_familia_actualizado_por_usuarios_id_fk" FOREIGN KEY ("actualizado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;