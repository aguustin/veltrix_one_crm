-- E17 · Integraciones del ecosistema (D06/DP11): vínculos con la identidad global, proyecciones
-- recibidas de otros productos y metadatos de las creaciones dirigidas.

-- AlterTable
ALTER TABLE "external_reference" ADD COLUMN "metadata" JSONB;

-- CreateTable
CREATE TABLE "identity_link" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "party_id" UUID NOT NULL,
    "global_subject_id" VARCHAR(200) NOT NULL,
    "subject_kind" VARCHAR(20) NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'active',
    "link_method" VARCHAR(20) NOT NULL,
    "linked_by" UUID,
    "linked_at" TIMESTAMPTZ(6) NOT NULL,
    "unlinked_by" UUID,
    "unlinked_at" TIMESTAMPTZ(6),
    "unlink_reason" VARCHAR(40),

    CONSTRAINT "identity_link_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shared_projection" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "party_id" UUID NOT NULL,
    "source_product" VARCHAR(20) NOT NULL,
    "projection_type" VARCHAR(60) NOT NULL,
    "payload" JSONB NOT NULL,
    "policy_ref" VARCHAR(200) NOT NULL,
    "source_updated_at" TIMESTAMPTZ(6) NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "shared_projection_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "identity_link_organization_id_party_id_idx" ON "identity_link"("organization_id", "party_id");
CREATE INDEX "identity_link_organization_id_global_subject_id_idx" ON "identity_link"("organization_id", "global_subject_id");
CREATE UNIQUE INDEX "shared_projection_organization_id_party_id_source_product_projection_type_key" ON "shared_projection"("organization_id", "party_id", "source_product", "projection_type");

-- Un vínculo activo por cliente y un cliente activo por sujeto (integracion-plataforma.md §5.5).
CREATE UNIQUE INDEX "identity_link_active_party_key" ON "identity_link"("organization_id", "party_id") WHERE "status" = 'active';
CREATE UNIQUE INDEX "identity_link_active_subject_key" ON "identity_link"("organization_id", "global_subject_id") WHERE "status" = 'active';

-- AddForeignKey
ALTER TABLE "identity_link" ADD CONSTRAINT "identity_link_organization_id_party_id_fkey" FOREIGN KEY ("organization_id", "party_id") REFERENCES "party"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "shared_projection" ADD CONSTRAINT "shared_projection_organization_id_party_id_fkey" FOREIGN KEY ("organization_id", "party_id") REFERENCES "party"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

ALTER TABLE "identity_link" ADD CONSTRAINT "identity_link_status_check" CHECK ("status" IN ('active', 'unlinked'));
ALTER TABLE "identity_link" ADD CONSTRAINT "identity_link_kind_check" CHECK ("subject_kind" IN ('person', 'organization'));
ALTER TABLE "identity_link" ADD CONSTRAINT "identity_link_method_check" CHECK ("link_method" IN ('manual', 'created_from'));
-- Clinic nunca es origen de datos hacia el CRM (§5.7): se impone también en la base.
ALTER TABLE "shared_projection" ADD CONSTRAINT "shared_projection_source_check" CHECK ("source_product" IN ('commerce', 'desk', 'projects'));

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['identity_link', 'shared_projection']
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
