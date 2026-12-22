-- Completa el RLS sin policies que ya tienen las demás tablas. No cambia ninguna fila.
ALTER TABLE "academia_personal" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "academia_personal_equipos" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "academia_personal_invitaciones" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "solicitudes_privacidad" ENABLE ROW LEVEL SECURITY;
