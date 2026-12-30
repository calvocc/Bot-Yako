CREATE TABLE "partidos_traidos" (
	"partido_id" uuid PRIMARY KEY NOT NULL,
	"traspaso_id" uuid,
	"traido_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "partidos_traidos" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "traspasos_equipo" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"equipo_id" uuid NOT NULL,
	"token" text NOT NULL,
	"estado" text DEFAULT 'abierto' NOT NULL,
	"academia_id" uuid,
	"equipo_destino_id" uuid,
	"creado_por" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"pedido_por" uuid,
	"pedido_en" timestamp with time zone,
	"recibido_por" uuid,
	"recibido_en" timestamp with time zone,
	CONSTRAINT "traspasos_equipo_token_unique" UNIQUE("token"),
	CONSTRAINT "traspasos_equipo_estado_check" CHECK ("traspasos_equipo"."estado" in ('abierto', 'pedido', 'recibido', 'cancelado')),
	CONSTRAINT "traspasos_equipo_academia_check" CHECK ("traspasos_equipo"."estado" not in ('pedido', 'recibido') or "traspasos_equipo"."academia_id" is not null)
);
--> statement-breakpoint
ALTER TABLE "traspasos_equipo" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "traspasos_ninos" (
	"traspaso_id" uuid NOT NULL,
	"jugador_id" uuid NOT NULL,
	"permitido" boolean NOT NULL,
	"decidido_por" uuid,
	"decidido_en" timestamp with time zone DEFAULT now() NOT NULL,
	"persona_id" uuid,
	"persona_destino_id" uuid,
	"jugador_destino_id" uuid,
	CONSTRAINT "traspasos_ninos_traspaso_id_jugador_id_pk" PRIMARY KEY("traspaso_id","jugador_id")
);
--> statement-breakpoint
ALTER TABLE "traspasos_ninos" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "partidos_traidos" ADD CONSTRAINT "partidos_traidos_partido_id_partidos_id_fk" FOREIGN KEY ("partido_id") REFERENCES "public"."partidos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partidos_traidos" ADD CONSTRAINT "partidos_traidos_traspaso_id_traspasos_equipo_id_fk" FOREIGN KEY ("traspaso_id") REFERENCES "public"."traspasos_equipo"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "traspasos_equipo" ADD CONSTRAINT "traspasos_equipo_equipo_id_equipos_id_fk" FOREIGN KEY ("equipo_id") REFERENCES "public"."equipos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "traspasos_equipo" ADD CONSTRAINT "traspasos_equipo_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "traspasos_equipo" ADD CONSTRAINT "traspasos_equipo_equipo_destino_id_equipos_id_fk" FOREIGN KEY ("equipo_destino_id") REFERENCES "public"."equipos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "traspasos_equipo" ADD CONSTRAINT "traspasos_equipo_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "traspasos_equipo" ADD CONSTRAINT "traspasos_equipo_pedido_por_usuarios_id_fk" FOREIGN KEY ("pedido_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "traspasos_equipo" ADD CONSTRAINT "traspasos_equipo_recibido_por_usuarios_id_fk" FOREIGN KEY ("recibido_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "traspasos_ninos" ADD CONSTRAINT "traspasos_ninos_traspaso_id_traspasos_equipo_id_fk" FOREIGN KEY ("traspaso_id") REFERENCES "public"."traspasos_equipo"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "traspasos_ninos" ADD CONSTRAINT "traspasos_ninos_jugador_id_jugadores_id_fk" FOREIGN KEY ("jugador_id") REFERENCES "public"."jugadores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "traspasos_ninos" ADD CONSTRAINT "traspasos_ninos_decidido_por_usuarios_id_fk" FOREIGN KEY ("decidido_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "traspasos_ninos" ADD CONSTRAINT "traspasos_ninos_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "traspasos_ninos" ADD CONSTRAINT "traspasos_ninos_persona_destino_id_personas_id_fk" FOREIGN KEY ("persona_destino_id") REFERENCES "public"."personas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "traspasos_ninos" ADD CONSTRAINT "traspasos_ninos_jugador_destino_id_jugadores_id_fk" FOREIGN KEY ("jugador_destino_id") REFERENCES "public"."jugadores"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_partidos_traidos_traspaso" ON "partidos_traidos" USING btree ("traspaso_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_traspasos_equipo_vigente" ON "traspasos_equipo" USING btree ("equipo_id") WHERE "traspasos_equipo"."estado" <> 'cancelado';--> statement-breakpoint
CREATE INDEX "idx_traspasos_equipo_academia" ON "traspasos_equipo" USING btree ("academia_id","estado");--> statement-breakpoint
CREATE INDEX "idx_traspasos_equipo_destino" ON "traspasos_equipo" USING btree ("equipo_destino_id");--> statement-breakpoint
CREATE INDEX "idx_traspasos_equipo_creado_por" ON "traspasos_equipo" USING btree ("creado_por");--> statement-breakpoint
CREATE INDEX "idx_traspasos_equipo_pedido_por" ON "traspasos_equipo" USING btree ("pedido_por");--> statement-breakpoint
CREATE INDEX "idx_traspasos_equipo_recibido_por" ON "traspasos_equipo" USING btree ("recibido_por");--> statement-breakpoint
CREATE INDEX "idx_traspasos_ninos_jugador" ON "traspasos_ninos" USING btree ("jugador_id");--> statement-breakpoint
CREATE INDEX "idx_traspasos_ninos_persona" ON "traspasos_ninos" USING btree ("persona_id");--> statement-breakpoint
CREATE INDEX "idx_traspasos_ninos_persona_destino" ON "traspasos_ninos" USING btree ("persona_destino_id");--> statement-breakpoint
CREATE INDEX "idx_traspasos_ninos_jugador_destino" ON "traspasos_ninos" USING btree ("jugador_destino_id");--> statement-breakpoint
CREATE INDEX "idx_traspasos_ninos_decidido_por" ON "traspasos_ninos" USING btree ("decidido_por");