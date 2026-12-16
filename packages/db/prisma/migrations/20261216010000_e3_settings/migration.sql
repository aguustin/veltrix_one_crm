-- Recordatorio que proponen las actividades nuevas (minutos de anticipación; NULL = ninguno).
ALTER TABLE "org_settings" ADD COLUMN "default_reminder_minutes" INTEGER DEFAULT 15;
ALTER TABLE "org_settings" ADD CONSTRAINT "org_settings_default_reminder"
  CHECK ("default_reminder_minutes" BETWEEN 0 AND 40320);

-- false: el usuario desactivó este tipo en la bandeja y sólo lo recibe por correo.
ALTER TABLE "notification" ADD COLUMN "in_app" BOOLEAN NOT NULL DEFAULT true;
