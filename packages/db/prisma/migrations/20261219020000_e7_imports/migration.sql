-- =============================================================================
-- E7 · Importaciones (D21)
-- =============================================================================
CREATE TYPE "import_status" AS ENUM ('uploading', 'analyzing', 'mapping', 'validating', 'ready',
  'running', 'completed', 'failed', 'cancelled', 'reverting', 'reverted');
CREATE TYPE "import_row_status" AS ENUM ('pending', 'create', 'update', 'invalid', 'skipped',
  'created', 'updated', 'failed');

CREATE TABLE "import_job" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "entity_type" VARCHAR(40) NOT NULL,
    "status" "import_status" NOT NULL,
    "filename" VARCHAR(200) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "storage_key" VARCHAR(300),
    "sheets" JSONB NOT NULL DEFAULT '[]',
    "sheet" INTEGER NOT NULL DEFAULT 0,
    "headers" JSONB NOT NULL DEFAULT '[]',
    "mapping" JSONB,
    "match_by" VARCHAR(20),
    "strategy" VARCHAR(10) NOT NULL DEFAULT 'create',
    "skip_empty" BOOLEAN NOT NULL DEFAULT true,
    "options" JSONB NOT NULL DEFAULT '{}',
    "counts" JSONB NOT NULL DEFAULT '{}',
    "error" VARCHAR(60),
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "started_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),
    "reverted_at" TIMESTAMPTZ(6),
    "rows_purged_at" TIMESTAMPTZ(6),

    CONSTRAINT "import_job_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "import_job_entity_type_check"
      CHECK ("entity_type" IN ('companies', 'people', 'leads', 'opportunities', 'activities')),
    CONSTRAINT "import_job_strategy_check" CHECK ("strategy" IN ('create', 'update', 'both'))
);
CREATE UNIQUE INDEX "import_job_organization_id_id_key" ON "import_job"("organization_id", "id");
CREATE INDEX "import_job_organization_id_created_at_idx"
  ON "import_job"("organization_id", "created_at" DESC);

CREATE TABLE "import_row" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "import_id" UUID NOT NULL,
    "row_number" INTEGER NOT NULL,
    "raw" JSONB NOT NULL,
    "normalized" JSONB,
    "status" "import_row_status" NOT NULL DEFAULT 'pending',
    "errors" JSONB NOT NULL DEFAULT '[]',
    "target_id" UUID,

    CONSTRAINT "import_row_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "import_row_organization_id_import_id_row_number_key"
  ON "import_row"("organization_id", "import_id", "row_number");
CREATE INDEX "import_row_organization_id_import_id_status_row_number_idx"
  ON "import_row"("organization_id", "import_id", "status", "row_number");

CREATE TABLE "import_mapping_template" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "entity_type" VARCHAR(40) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "mapping" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "import_mapping_template_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "import_mapping_template_organization_id_owner_id_entity_typ_key"
  ON "import_mapping_template"("organization_id", "owner_id", "entity_type", "name");

CREATE TABLE "external_reference" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "system" VARCHAR(60) NOT NULL,
    "entity_type" VARCHAR(40) NOT NULL,
    "entity_id" UUID NOT NULL,
    "external_id" VARCHAR(200) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "external_reference_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "external_reference_organization_id_system_entity_type_exter_key"
  ON "external_reference"("organization_id", "system", "entity_type", "external_id");
CREATE INDEX "external_reference_organization_id_entity_type_entity_id_idx"
  ON "external_reference"("organization_id", "entity_type", "entity_id");

ALTER TABLE "import_job" ADD CONSTRAINT "import_job_organization_id_created_by_id_fkey"
  FOREIGN KEY ("organization_id", "created_by_id") REFERENCES "member"("organization_id", "id")
  ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "import_row" ADD CONSTRAINT "import_row_organization_id_import_id_fkey"
  FOREIGN KEY ("organization_id", "import_id") REFERENCES "import_job"("organization_id", "id")
  ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "import_mapping_template" ADD CONSTRAINT "import_mapping_template_organization_id_owner_id_fkey"
  FOREIGN KEY ("organization_id", "owner_id") REFERENCES "member"("organization_id", "id")
  ON DELETE CASCADE ON UPDATE RESTRICT;

ALTER TABLE "notification" ADD COLUMN "import_id" UUID;
ALTER TABLE "notification" ADD CONSTRAINT "notification_organization_id_import_id_fkey"
  FOREIGN KEY ("organization_id", "import_id") REFERENCES "import_job"("organization_id", "id")
  ON DELETE CASCADE ON UPDATE RESTRICT;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['import_job', 'import_row', 'import_mapping_template', 'external_reference']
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
