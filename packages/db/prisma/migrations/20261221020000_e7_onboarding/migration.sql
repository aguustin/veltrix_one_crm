-- E7: onboarding (docs/ux-ui.md §7.20). Asistente del administrador, checklist, recorridos y datos
-- de demostración eliminables.

ALTER TABLE "org_settings" ADD COLUMN "onboarding_completed_at" TIMESTAMPTZ(6);

-- Avance de cada usuario: checklist descartado y recorridos ya vistos.
CREATE TABLE "onboarding_progress" (
    "member_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "checklist_dismissed_at" TIMESTAMPTZ(6),
    "tours_seen" TEXT[] NOT NULL DEFAULT '{}',
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "onboarding_progress_pkey" PRIMARY KEY ("member_id")
);
CREATE UNIQUE INDEX "onboarding_progress_organization_id_member_id_key"
  ON "onboarding_progress"("organization_id", "member_id");
ALTER TABLE "onboarding_progress" ADD CONSTRAINT "onboarding_progress_organization_id_member_id_fkey"
  FOREIGN KEY ("organization_id", "member_id") REFERENCES "member"("organization_id", "id")
  ON DELETE CASCADE ON UPDATE RESTRICT;

-- Cada registro creado por los datos de demostración, para eliminarlos todos y sólo ellos.
CREATE TABLE "demo_record" (
    "organization_id" UUID NOT NULL,
    "entity_type" VARCHAR(40) NOT NULL,
    "entity_id" UUID NOT NULL,

    CONSTRAINT "demo_record_pkey" PRIMARY KEY ("organization_id", "entity_type", "entity_id")
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['onboarding_progress', 'demo_record']
  LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO crm_app
         USING (organization_id = (SELECT app_current_org()))
         WITH CHECK (organization_id = (SELECT app_current_org()))', t);
  END LOOP;
END $$;
