-- E8: personalización avanzada (docs/implementacion.md §E8). Campos obligatorios por etapa, estado o
-- tipo; formularios configurables; vistas de equipo y organización, fijadas y por defecto por rol.

-- Vistas compartidas: las de equipo llevan el equipo.
ALTER TABLE "saved_view" ADD COLUMN "team_id" UUID;
CREATE UNIQUE INDEX "saved_view_organization_id_id_key" ON "saved_view"("organization_id", "id");
CREATE INDEX "saved_view_organization_id_entity_type_visibility_idx"
  ON "saved_view"("organization_id", "entity_type", "visibility");
ALTER TABLE "saved_view" ADD CONSTRAINT "saved_view_organization_id_team_id_fkey"
  FOREIGN KEY ("organization_id", "team_id") REFERENCES "team"("organization_id", "id")
  ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "saved_view" ADD CONSTRAINT "saved_view_team_check"
  CHECK (("visibility" = 'team') = ("team_id" IS NOT NULL));

CREATE TABLE "view_pin" (
    "organization_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "saved_view_id" UUID NOT NULL,
    "sort" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "view_pin_pkey" PRIMARY KEY ("member_id", "saved_view_id")
);
ALTER TABLE "view_pin" ADD CONSTRAINT "view_pin_organization_id_member_id_fkey"
  FOREIGN KEY ("organization_id", "member_id") REFERENCES "member"("organization_id", "id")
  ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "view_pin" ADD CONSTRAINT "view_pin_organization_id_saved_view_id_fkey"
  FOREIGN KEY ("organization_id", "saved_view_id") REFERENCES "saved_view"("organization_id", "id")
  ON DELETE CASCADE ON UPDATE RESTRICT;

CREATE TABLE "view_role_default" (
    "organization_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "entity_type" VARCHAR(40) NOT NULL,
    "saved_view_id" UUID NOT NULL,

    CONSTRAINT "view_role_default_pkey" PRIMARY KEY ("organization_id", "role_id", "entity_type")
);
ALTER TABLE "view_role_default" ADD CONSTRAINT "view_role_default_organization_id_role_id_fkey"
  FOREIGN KEY ("organization_id", "role_id") REFERENCES "role"("organization_id", "id")
  ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "view_role_default" ADD CONSTRAINT "view_role_default_organization_id_saved_view_id_fkey"
  FOREIGN KEY ("organization_id", "saved_view_id") REFERENCES "saved_view"("organization_id", "id")
  ON DELETE CASCADE ON UPDATE RESTRICT;

CREATE TABLE "field_requirement" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "entity_type" VARCHAR(40) NOT NULL,
    "field_ref" VARCHAR(80) NOT NULL,
    "condition_type" VARCHAR(20) NOT NULL,
    "condition_value" VARCHAR(80) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "field_requirement_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "field_requirement_condition_field_key"
  ON "field_requirement"("organization_id", "entity_type", "condition_type", "condition_value", "field_ref");

CREATE TABLE "form_layout" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "entity_type" VARCHAR(40) NOT NULL,
    "variant" VARCHAR(40) NOT NULL DEFAULT '',
    "sections" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "form_layout_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "form_layout_organization_id_entity_type_variant_key"
  ON "form_layout"("organization_id", "entity_type", "variant");

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['view_pin', 'view_role_default', 'field_requirement', 'form_layout']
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
