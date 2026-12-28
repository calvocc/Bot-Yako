CREATE TYPE "public"."estado_paquete_anuncios" AS ENUM('pendiente', 'activo', 'cancelado');--> statement-breakpoint
ALTER TYPE "public"."tipo_aviso_staff" ADD VALUE 'anuncios_paquete';--> statement-breakpoint
ALTER TYPE "public"."tipo_envio_whatsapp" ADD VALUE 'anuncio';--> statement-breakpoint
CREATE TABLE "anuncios" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"academia_id" uuid NOT NULL,
	"titulo" text NOT NULL,
	"texto" text NOT NULL,
	"alcance" "alcance_comunicado" NOT NULL,
	"sede_id" uuid,
	"categoria_id" uuid,
	"equipo_id" uuid,
	"gastados" integer NOT NULL,
	"creado_por" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "anuncios_gastados_check" CHECK ("anuncios"."gastados" >= 0),
	CONSTRAINT "anuncios_alcance_destino_check" CHECK (("anuncios"."alcance" = 'academia' and "anuncios"."sede_id" is null and "anuncios"."categoria_id" is null and "anuncios"."equipo_id" is null)
        or ("anuncios"."alcance" = 'sede' and "anuncios"."sede_id" is not null and "anuncios"."categoria_id" is null and "anuncios"."equipo_id" is null)
        or ("anuncios"."alcance" = 'categoria' and "anuncios"."categoria_id" is not null and "anuncios"."sede_id" is null and "anuncios"."equipo_id" is null)
        or ("anuncios"."alcance" = 'equipo' and "anuncios"."equipo_id" is not null and "anuncios"."sede_id" is null and "anuncios"."categoria_id" is null))
);
--> statement-breakpoint
CREATE TABLE "anuncios_imagenes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"academia_id" uuid NOT NULL,
	"anuncio_id" uuid,
	"orden" smallint,
	"texto" text,
	"clave_r2" text NOT NULL,
	"media_id" text,
	"subida_por" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "anuncios_imagenes_orden_check" CHECK (("anuncios_imagenes"."anuncio_id" is null) = ("anuncios_imagenes"."orden" is null))
);
--> statement-breakpoint
CREATE TABLE "paquetes_anuncios" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"academia_id" uuid NOT NULL,
	"codigo" text NOT NULL,
	"nombre" text NOT NULL,
	"mensajes" integer NOT NULL,
	"precio" integer NOT NULL,
	"gastados" integer DEFAULT 0 NOT NULL,
	"estado" "estado_paquete_anuncios" DEFAULT 'pendiente' NOT NULL,
	"pedido_por" uuid,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"comprobante_en" timestamp with time zone,
	"activado_en" timestamp with time zone,
	"activado_por" uuid,
	CONSTRAINT "paquetes_anuncios_codigo_unique" UNIQUE("codigo"),
	CONSTRAINT "paquetes_anuncios_valores_check" CHECK ("paquetes_anuncios"."mensajes" > 0 and "paquetes_anuncios"."precio" >= 0),
	CONSTRAINT "paquetes_anuncios_gastados_check" CHECK ("paquetes_anuncios"."gastados" between 0 and "paquetes_anuncios"."mensajes")
);
--> statement-breakpoint
ALTER TABLE "whatsapp_envios" ADD COLUMN "paquete_id" uuid;--> statement-breakpoint
ALTER TABLE "whatsapp_permisos" ADD COLUMN "anuncios" boolean;--> statement-breakpoint
ALTER TABLE "whatsapp_permisos" ADD COLUMN "anuncios_respondido_en" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "whatsapp_permisos" ADD COLUMN "anuncios_version" smallint;--> statement-breakpoint
ALTER TABLE "anuncios" ADD CONSTRAINT "anuncios_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "anuncios" ADD CONSTRAINT "anuncios_sede_id_sedes_id_fk" FOREIGN KEY ("sede_id") REFERENCES "public"."sedes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "anuncios" ADD CONSTRAINT "anuncios_categoria_id_categorias_id_fk" FOREIGN KEY ("categoria_id") REFERENCES "public"."categorias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "anuncios" ADD CONSTRAINT "anuncios_equipo_id_equipos_id_fk" FOREIGN KEY ("equipo_id") REFERENCES "public"."equipos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "anuncios" ADD CONSTRAINT "anuncios_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "anuncios_imagenes" ADD CONSTRAINT "anuncios_imagenes_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "anuncios_imagenes" ADD CONSTRAINT "anuncios_imagenes_anuncio_id_anuncios_id_fk" FOREIGN KEY ("anuncio_id") REFERENCES "public"."anuncios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "anuncios_imagenes" ADD CONSTRAINT "anuncios_imagenes_subida_por_usuarios_id_fk" FOREIGN KEY ("subida_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paquetes_anuncios" ADD CONSTRAINT "paquetes_anuncios_academia_id_academias_id_fk" FOREIGN KEY ("academia_id") REFERENCES "public"."academias"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paquetes_anuncios" ADD CONSTRAINT "paquetes_anuncios_pedido_por_usuarios_id_fk" FOREIGN KEY ("pedido_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paquetes_anuncios" ADD CONSTRAINT "paquetes_anuncios_activado_por_usuarios_id_fk" FOREIGN KEY ("activado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_anuncios_academia_fecha" ON "anuncios" USING btree ("academia_id","creado_en" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_anuncios_imagenes_academia" ON "anuncios_imagenes" USING btree ("academia_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_anuncios_imagenes_orden" ON "anuncios_imagenes" USING btree ("anuncio_id","orden");--> statement-breakpoint
CREATE INDEX "idx_anuncios_imagenes_sueltas" ON "anuncios_imagenes" USING btree ("creado_en") WHERE "anuncios_imagenes"."anuncio_id" is null;--> statement-breakpoint
CREATE INDEX "idx_paquetes_anuncios_academia" ON "paquetes_anuncios" USING btree ("academia_id","estado");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_paquetes_anuncios_pendiente" ON "paquetes_anuncios" USING btree ("academia_id") WHERE "paquetes_anuncios"."estado" = 'pendiente';--> statement-breakpoint
ALTER TABLE "whatsapp_envios" ADD CONSTRAINT "whatsapp_envios_paquete_id_paquetes_anuncios_id_fk" FOREIGN KEY ("paquete_id") REFERENCES "public"."paquetes_anuncios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_whatsapp_envios_paquete" ON "whatsapp_envios" USING btree ("paquete_id");--> statement-breakpoint
ALTER TABLE "anuncios" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "anuncios_imagenes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "paquetes_anuncios" ENABLE ROW LEVEL SECURITY;
