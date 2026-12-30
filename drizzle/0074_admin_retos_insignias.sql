CREATE TABLE "insignias_catalogo" (
	"clave" text PRIMARY KEY NOT NULL,
	"nombre" text NOT NULL,
	"icono" text DEFAULT 'balon' NOT NULL,
	"categoria" text DEFAULT 'partido' NOT NULL,
	"posiciones" text[] DEFAULT '{}'::text[] NOT NULL,
	"metrica" text NOT NULL,
	"cantidad" integer DEFAULT 1 NOT NULL,
	"ventana" text DEFAULT 'partido' NOT NULL,
	"puntos" integer DEFAULT 0 NOT NULL,
	"sorpresa" boolean DEFAULT false NOT NULL,
	"del_sistema" boolean DEFAULT false NOT NULL,
	"archivada_en" timestamp with time zone,
	"regla_desde" date,
	"creado_por" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "insignias_catalogo_cantidad_check" CHECK ("insignias_catalogo"."cantidad" >= 1),
	CONSTRAINT "insignias_catalogo_puntos_check" CHECK ("insignias_catalogo"."puntos" between 0 and 500),
	CONSTRAINT "insignias_catalogo_categoria_check" CHECK ("insignias_catalogo"."categoria" in ('partido', 'sorpresa', 'racha')),
	CONSTRAINT "insignias_catalogo_ventana_check" CHECK ("insignias_catalogo"."ventana" in ('partido', 'semana', 'mes', 'temporada'))
);
--> statement-breakpoint
ALTER TABLE "insignias_catalogo" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "retos_catalogo" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"nombre" text NOT NULL,
	"como_se_hace" text NOT NULL,
	"posiciones" text[] DEFAULT '{}'::text[] NOT NULL,
	"edad" text DEFAULT 'todas' NOT NULL,
	"meta" integer DEFAULT 1 NOT NULL,
	"unidad" text DEFAULT 'repeticiones' NOT NULL,
	"puntos" integer DEFAULT 10 NOT NULL,
	"es_destacado" boolean DEFAULT false NOT NULL,
	"archivado_en" timestamp with time zone,
	"creado_por" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "retos_catalogo_meta_check" CHECK ("retos_catalogo"."meta" >= 1),
	CONSTRAINT "retos_catalogo_puntos_check" CHECK ("retos_catalogo"."puntos" between 0 and 500),
	CONSTRAINT "retos_catalogo_edad_check" CHECK ("retos_catalogo"."edad" in ('todas', '6_11', '12_17')),
	CONSTRAINT "retos_catalogo_unidad_check" CHECK ("retos_catalogo"."unidad" in ('repeticiones', 'minutos', 'dias', 'una_vez'))
);
--> statement-breakpoint
ALTER TABLE "retos_catalogo" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "retos_semana" (
	"semana" date PRIMARY KEY NOT NULL,
	"reto_semana_id" uuid,
	"reto_arquero_id" uuid,
	"reto_defensa_id" uuid,
	"reto_medio_id" uuid,
	"reto_delantero_id" uuid,
	"insignia_sorpresa_clave" text,
	"actualizado_por" uuid,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "retos_semana" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "insignias_logros" ADD COLUMN "puntos_ganados" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "insignias_catalogo" ADD CONSTRAINT "insignias_catalogo_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retos_catalogo" ADD CONSTRAINT "retos_catalogo_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retos_semana" ADD CONSTRAINT "retos_semana_reto_semana_id_retos_catalogo_id_fk" FOREIGN KEY ("reto_semana_id") REFERENCES "public"."retos_catalogo"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retos_semana" ADD CONSTRAINT "retos_semana_reto_arquero_id_retos_catalogo_id_fk" FOREIGN KEY ("reto_arquero_id") REFERENCES "public"."retos_catalogo"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retos_semana" ADD CONSTRAINT "retos_semana_reto_defensa_id_retos_catalogo_id_fk" FOREIGN KEY ("reto_defensa_id") REFERENCES "public"."retos_catalogo"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retos_semana" ADD CONSTRAINT "retos_semana_reto_medio_id_retos_catalogo_id_fk" FOREIGN KEY ("reto_medio_id") REFERENCES "public"."retos_catalogo"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retos_semana" ADD CONSTRAINT "retos_semana_reto_delantero_id_retos_catalogo_id_fk" FOREIGN KEY ("reto_delantero_id") REFERENCES "public"."retos_catalogo"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retos_semana" ADD CONSTRAINT "retos_semana_insignia_sorpresa_clave_insignias_catalogo_clave_fk" FOREIGN KEY ("insignia_sorpresa_clave") REFERENCES "public"."insignias_catalogo"("clave") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retos_semana" ADD CONSTRAINT "retos_semana_actualizado_por_usuarios_id_fk" FOREIGN KEY ("actualizado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;

--> statement-breakpoint
INSERT INTO "insignias_catalogo" ("clave", "nombre", "icono", "categoria", "posiciones", "metrica", "cantidad", "ventana", "puntos", "sorpresa", "del_sistema") VALUES
  ('primer_gol', 'Primer gol', 'balon', 'partido', '{}', 'goles', 1, 'temporada', 0, false, true),
  ('hat_trick', 'Hat-trick', 'balon', 'partido', '{}', 'goles', 3, 'partido', 0, false, true),
  ('muro', 'Muro', 'mano', 'partido', '{arquero}', 'atajadas', 5, 'partido', 0, false, true),
  ('figura', 'Figura del partido', 'corona', 'partido', '{}', 'figura', 1, 'partido', 0, false, true),
  ('racha_10', 'Racha de 10', 'rayo', 'racha', '{}', 'dias_racha', 10, 'temporada', 0, false, true),
  ('mes_perfecto', 'Mes perfecto', 'escudo', 'racha', '{}', 'mes_perfecto', 1, 'mes', 0, false, true),
  ('juego_limpio', 'Juego limpio', 'escudo', 'partido', '{}', 'juego_limpio', 10, 'temporada', 0, false, true),
  ('debut_torneo', 'Debut en torneo', 'arco', 'partido', '{}', 'debut_torneo', 1, 'temporada', 0, false, true),
  ('campeon_copa', 'Campeón de copa', 'corona', 'partido', '{}', 'campeon_copa', 1, 'temporada', 0, false, true),
  ('familia_colaboradora_1', 'Familia colaboradora', 'escudo', 'partido', '{}', 'familia_colaboradora', 1, 'temporada', 0, false, true),
  ('familia_colaboradora_2', 'Familia colaboradora, segundo grado', 'escudo', 'partido', '{}', 'familia_colaboradora', 5, 'temporada', 0, false, true),
  ('familia_colaboradora_3', 'Familia colaboradora, tercer grado', 'escudo', 'partido', '{}', 'familia_colaboradora', 10, 'temporada', 0, false, true)
ON CONFLICT ("clave") DO NOTHING;
