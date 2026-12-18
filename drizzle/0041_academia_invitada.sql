ALTER TYPE "public"."estado_cuenta_academia" ADD VALUE 'invitada';--> statement-breakpoint
ALTER TABLE "cuentas_academia" ADD COLUMN "invitada_desde" date;