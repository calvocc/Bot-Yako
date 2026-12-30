CREATE TABLE "racha_config" (
	"persona_id" uuid PRIMARY KEY NOT NULL,
	"dias_entreno" smallint[] DEFAULT '{1,3,5}'::smallint[] NOT NULL,
	"historial_dias" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"rango_edad" text,
	"pausada_desde" date,
	"pausada_motivo" text,
	"pausas" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"actualizado_por" uuid,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "racha_config_dias_descanso_check" CHECK (cardinality("racha_config"."dias_entreno") <= 6),
	CONSTRAINT "racha_config_rango_edad_check" CHECK ("racha_config"."rango_edad" is null or "racha_config"."rango_edad" in ('6_8', '9_11', '12_14', '15_mas'))
);
--> statement-breakpoint
ALTER TABLE "racha_config" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "racha_dias" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"persona_id" uuid NOT NULL,
	"fecha" date NOT NULL,
	"marca" text NOT NULL,
	"origen" text DEFAULT 'familia' NOT NULL,
	"marcado_por" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "racha_dias_persona_fecha_key" UNIQUE("persona_id","fecha"),
	CONSTRAINT "racha_dias_marca_check" CHECK ("racha_dias"."marca" in ('entrene', 'jugue', 'descanse', 'reto', 'comodin')),
	CONSTRAINT "racha_dias_origen_check" CHECK ("racha_dias"."origen" in ('familia', 'jugador'))
);
--> statement-breakpoint
ALTER TABLE "racha_dias" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "retos_cumplidos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"persona_id" uuid NOT NULL,
	"reto_id" uuid NOT NULL,
	"semana" date NOT NULL,
	"fecha" date NOT NULL,
	"es_de_la_semana" boolean DEFAULT false NOT NULL,
	"cuenta_en_ranking" boolean DEFAULT false NOT NULL,
	"puntos_ganados" integer DEFAULT 0 NOT NULL,
	"marcado_por" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "retos_cumplidos_persona_semana_reto_key" UNIQUE("persona_id","semana","reto_id"),
	CONSTRAINT "retos_cumplidos_puntos_check" CHECK ("retos_cumplidos"."puntos_ganados" between 0 and 500)
);
--> statement-breakpoint
ALTER TABLE "retos_cumplidos" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "retos_catalogo" DROP CONSTRAINT "retos_catalogo_edad_check";--> statement-breakpoint
ALTER TABLE "insignias_niveles" ADD COLUMN "solo_personal" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "retos_catalogo" ADD COLUMN "nivel_impacto" text DEFAULT 'bajo' NOT NULL;--> statement-breakpoint
ALTER TABLE "retos_catalogo" ADD COLUMN "tipo_superficie" text DEFAULT 'cualquiera' NOT NULL;--> statement-breakpoint
ALTER TABLE "retos_catalogo" ADD COLUMN "nivel_dificultad" text DEFAULT 'basico' NOT NULL;--> statement-breakpoint
ALTER TABLE "retos_catalogo" ADD COLUMN "material" text;--> statement-breakpoint
ALTER TABLE "racha_config" ADD CONSTRAINT "racha_config_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "racha_config" ADD CONSTRAINT "racha_config_actualizado_por_usuarios_id_fk" FOREIGN KEY ("actualizado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "racha_dias" ADD CONSTRAINT "racha_dias_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "racha_dias" ADD CONSTRAINT "racha_dias_marcado_por_usuarios_id_fk" FOREIGN KEY ("marcado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retos_cumplidos" ADD CONSTRAINT "retos_cumplidos_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retos_cumplidos" ADD CONSTRAINT "retos_cumplidos_reto_id_retos_catalogo_id_fk" FOREIGN KEY ("reto_id") REFERENCES "public"."retos_catalogo"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retos_cumplidos" ADD CONSTRAINT "retos_cumplidos_marcado_por_usuarios_id_fk" FOREIGN KEY ("marcado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_racha_dias_persona_fecha" ON "racha_dias" USING btree ("persona_id","fecha" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_retos_cumplidos_persona_fecha" ON "retos_cumplidos" USING btree ("persona_id","fecha" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "retos_catalogo" ADD CONSTRAINT "retos_catalogo_impacto_check" CHECK ("retos_catalogo"."nivel_impacto" in ('bajo', 'medio', 'alto'));--> statement-breakpoint
ALTER TABLE "retos_catalogo" ADD CONSTRAINT "retos_catalogo_superficie_check" CHECK ("retos_catalogo"."tipo_superficie" in ('cualquiera', 'pared', 'blanda'));--> statement-breakpoint
ALTER TABLE "retos_catalogo" ADD CONSTRAINT "retos_catalogo_dificultad_check" CHECK ("retos_catalogo"."nivel_dificultad" in ('basico', 'intermedio', 'avanzado'));--> statement-breakpoint
ALTER TABLE "retos_catalogo" ADD CONSTRAINT "retos_catalogo_edad_check" CHECK ("retos_catalogo"."edad" in ('todas', '6_8', '9_11', '12_14', '15_mas', '6_11', '12_17'));

--> statement-breakpoint
INSERT INTO "insignias_catalogo" ("clave", "nombre", "icono", "categoria", "posiciones", "metrica", "cantidad", "ventana", "puntos", "sorpresa", "del_sistema")
VALUES
  ('racha_7', 'Una semana', 'rayo', 'racha', '{}'::text[], 'dias_racha', 7, 'temporada', 0, false, true),
  ('racha_30', 'Un mes', 'rayo', 'racha', '{}'::text[], 'dias_racha', 30, 'temporada', 0, false, true),
  ('racha_100', '100 días', 'corona', 'racha', '{}'::text[], 'dias_racha', 100, 'temporada', 0, false, true),
  ('racha_365', 'Un año', 'corona', 'racha', '{}'::text[], 'dias_racha', 365, 'temporada', 0, false, true)
ON CONFLICT ("clave") DO NOTHING;
--> statement-breakpoint
INSERT INTO "retos_catalogo" ("id", "nombre", "como_se_hace", "material", "posiciones", "edad", "nivel_impacto", "tipo_superficie", "nivel_dificultad", "meta", "unidad", "puntos", "es_destacado")
VALUES
  ('00000000-0000-4000-a000-000000000001', 'Dominio lúdico con ambos pies', 'Alterna toques suaves con pie derecho e izquierdo dejando dar un bote entre toque y toque.', 'Balón', '{}'::text[], '6_8', 'bajo', 'cualquiera', 'basico', 30, 'repeticiones', 20, true),
  ('00000000-0000-4000-a000-000000000002', '50 pases con pared a dos perfiles', 'Da un pase firme contra la pared, recibe con borde interno y devuelve cambiando de pie.', 'Balón y pared', '{}'::text[], 'todas', 'bajo', 'pared', 'basico', 50, 'repeticiones', 20, true),
  ('00000000-0000-4000-a000-000000000003', 'Slalom con 2 botellas y cambio de ritmo', 'Conduce en ocho alrededor de 2 botellas separadas 3 pasos y acelera 3 metros al salir.', 'Balón y 2 botellas', '{}'::text[], '9_11', 'medio', 'cualquiera', 'intermedio', 12, 'repeticiones', 20, true),
  ('00000000-0000-4000-a000-000000000004', 'Control orientado y arranque explosivo', 'Recibe de pared, orienta el balón fuera de las botellas y salta en dos tiempos hacia el arranque.', 'Balón, pared y 2 botellas', '{}'::text[], '12_14', 'alto', 'blanda', 'avanzado', 15, 'repeticiones', 20, true),
  ('00000000-0000-4000-a000-000000000005', 'Atrapa y asegura con el cuerpo', 'Lanza el balón suave contra la pared y atrápalo llevando las manos al pecho sin rebote.', 'Balón y pared', '{arquero}'::text[], '6_8', 'bajo', 'pared', 'basico', 25, 'repeticiones', 10, false),
  ('00000000-0000-4000-a000-000000000006', 'Reacción contra pared y blocaje limpio', 'Toca una botella, gira rápido y bloquea el balón que vuelve de la pared en posición base.', 'Balón, pared y 2 botellas', '{arquero}'::text[], '9_11', 'medio', 'pared', 'intermedio', 20, 'repeticiones', 10, false),
  ('00000000-0000-4000-a000-000000000007', 'Desplazamiento lateral y caída técnica', 'Desplázate lateral entre 2 botellas y realiza caída controlada sobre césped asegurando el balón.', 'Balón y 2 botellas', '{arquero}'::text[], '12_14', 'medio', 'blanda', 'intermedio', 16, 'repeticiones', 10, false),
  ('00000000-0000-4000-a000-000000000008', 'Salto reactivo y despeje aéreo', 'Haz un paso de impulso, salta arriba con rodilla protectora y atrapa el balón en el punto más alto.', 'Balón', '{arquero}'::text[], '15_mas', 'alto', 'blanda', 'avanzado', 12, 'repeticiones', 10, false),
  ('00000000-0000-4000-a000-000000000009', 'Perfil defensivo y conducción segura', 'Retrocede perfilado entre 2 botellas manteniendo el centro bajo y sal conduciendo con cabeza arriba.', 'Balón y 2 botellas', '{defensa}'::text[], '6_8', 'bajo', 'cualquiera', 'basico', 10, 'minutos', 10, false),
  ('00000000-0000-4000-a000-000000000010', 'Salida limpia con pierna hábil y débil', 'Controla el rebote de pared y da un pase raso y tenso alternando pierna derecha e izquierda.', 'Balón y pared', '{defensa}'::text[], 'todas', 'bajo', 'pared', 'basico', 40, 'repeticiones', 10, false),
  ('00000000-0000-4000-a000-000000000011', 'Frenado y giro en 1 vs 1', 'Simula cierre hacia la primera botella, frena en apoyo bajo, gira rápido y despeja con control.', 'Balón y 2 botellas', '{defensa}'::text[], '9_11', 'medio', 'cualquiera', 'intermedio', 15, 'repeticiones', 10, false),
  ('00000000-0000-4000-a000-000000000012', 'Salto de despeje y cambio de frente', 'Realiza un salto vertical sobre césped, cae equilibrado y envía un pase firme hacia el otro perfil.', 'Balón y 2 botellas', '{defensa}'::text[], '12_14', 'alto', 'blanda', 'avanzado', 14, 'repeticiones', 10, false),
  ('00000000-0000-4000-a000-000000000013', 'Control orientado mirando atrás', 'Antes de recibir de la pared, mira rápido sobre el hombro y orienta el primer toque al lado libre.', 'Balón y pared', '{medio}'::text[], '6_8', 'bajo', 'pared', 'basico', 30, 'repeticiones', 10, false),
  ('00000000-0000-4000-a000-000000000014', 'Pared a un toque con ambos perfiles', 'Encadena pases a un solo toque contra la pared manteniendo ritmo constante y pie firme.', 'Balón y pared', '{medio}'::text[], 'todas', 'bajo', 'pared', 'intermedio', 40, 'repeticiones', 10, false),
  ('00000000-0000-4000-a000-000000000015', 'Escaneo visual y giro 180° entre botellas', 'Recibe entre 2 botellas, gira en un toque protegiendo el balón y acelera 2 pasos hacia el otro lado.', 'Balón y 2 botellas', '{medio}'::text[], '9_11', 'medio', 'cualquiera', 'intermedio', 16, 'repeticiones', 10, false),
  ('00000000-0000-4000-a000-000000000016', 'Recepción bajo presión y cambio de ritmo', 'Salta suave en apoyo, orienta el primer toque fuera de las botellas y cambia de velocidad 4 metros.', 'Balón, pared y 2 botellas', '{medio}'::text[], '15_mas', 'alto', 'blanda', 'avanzado', 15, 'repeticiones', 10, false),
  ('00000000-0000-4000-a000-000000000017', 'Conducción corta y definición precisa', 'Conduce entre 2 botellas en pasos cortos y golpea suave apuntando a una marca fija en la pared.', 'Balón, pared y 2 botellas', '{delantero}'::text[], '6_8', 'bajo', 'pared', 'basico', 20, 'repeticiones', 10, false),
  ('00000000-0000-4000-a000-000000000018', 'Control con pared y remate de primera', 'Da pase fuerte a la pared, perfila el cuerpo y define con borde interno hacia un objetivo.', 'Balón y pared', '{delantero}'::text[], 'todas', 'bajo', 'pared', 'basico', 30, 'repeticiones', 10, false),
  ('00000000-0000-4000-a000-000000000019', 'Amague entre botellas y disparo con pierna débil', 'Haz un amague hacia fuera, recorta hacia dentro entre las botellas y define con tu pierna menos hábil.', 'Balón, pared y 2 botellas', '{delantero}'::text[], '9_11', 'medio', 'pared', 'intermedio', 18, 'repeticiones', 10, false),
  ('00000000-0000-4000-a000-000000000020', 'Desmarque explosivo, control y remate', 'Finta corta entre botellas sobre césped, desmarque explosivo, control orientado y definición rápida.', 'Balón y 2 botellas', '{delantero}'::text[], '12_14', 'alto', 'blanda', 'avanzado', 15, 'repeticiones', 10, false)
ON CONFLICT ("id") DO NOTHING;
