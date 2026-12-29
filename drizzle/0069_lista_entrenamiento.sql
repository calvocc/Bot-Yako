CREATE TABLE "entrenamiento_marcas" (
	"entrenamiento_id" uuid NOT NULL,
	"jugador_id" uuid NOT NULL,
	"presente" boolean NOT NULL,
	"marcado_en" timestamp with time zone,
	"usuario_id" uuid,
	"guardado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "entrenamiento_marcas_entrenamiento_id_jugador_id_pk" PRIMARY KEY("entrenamiento_id","jugador_id")
);
--> statement-breakpoint
ALTER TABLE "entrenamientos_recurrentes" ADD COLUMN "desde" date;--> statement-breakpoint
ALTER TABLE "entrenamiento_marcas" ADD CONSTRAINT "entrenamiento_marcas_entrenamiento_id_entrenamientos_id_fk" FOREIGN KEY ("entrenamiento_id") REFERENCES "public"."entrenamientos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entrenamiento_marcas" ADD CONSTRAINT "entrenamiento_marcas_jugador_id_jugadores_id_fk" FOREIGN KEY ("jugador_id") REFERENCES "public"."jugadores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entrenamiento_marcas" ADD CONSTRAINT "entrenamiento_marcas_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_entrenamiento_marcas_jugador" ON "entrenamiento_marcas" USING btree ("jugador_id");--> statement-breakpoint
ALTER TABLE "entrenamiento_marcas" ENABLE ROW LEVEL SECURITY;
