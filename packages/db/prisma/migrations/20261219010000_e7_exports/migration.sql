-- =============================================================================
-- E7 · Exportaciones (D14)
-- =============================================================================
CREATE TYPE "export_status" AS ENUM ('queued', 'running', 'ready', 'failed', 'expired');

CREATE TABLE "export_job" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "requested_by_id" UUID NOT NULL,
    "entity_type" VARCHAR(40) NOT NULL,
    "query" JSONB NOT NULL,
    "columns" JSONB NOT NULL,
    "format" VARCHAR(10) NOT NULL,
    "locale" VARCHAR(5) NOT NULL,
    "status" "export_status" NOT NULL,
    "large" BOOLEAN NOT NULL DEFAULT false,
    "row_count" INTEGER,
    "storage_key" VARCHAR(300),
    "filename" VARCHAR(200),
    "size_bytes" INTEGER,
    "error" VARCHAR(60),
    "expires_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "finished_at" TIMESTAMPTZ(6),

    CONSTRAINT "export_job_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "export_job_format_check" CHECK ("format" IN ('csv', 'xlsx'))
);

CREATE INDEX "export_job_organization_id_requested_by_id_created_at_idx"
  ON "export_job"("organization_id", "requested_by_id", "created_at" DESC);
CREATE INDEX "export_job_status_expires_at_idx" ON "export_job"("status", "expires_at");

ALTER TABLE "export_job" ADD CONSTRAINT "export_job_organization_id_requested_by_id_fkey"
  FOREIGN KEY ("organization_id", "requested_by_id") REFERENCES "member"("organization_id", "id")
  ON DELETE CASCADE ON UPDATE RESTRICT;

GRANT SELECT, INSERT, UPDATE ON "export_job" TO crm_app;
ALTER TABLE "export_job" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "export_job" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "export_job" TO crm_app
  USING (organization_id = (SELECT app_current_org()))
  WITH CHECK (organization_id = (SELECT app_current_org()));

-- Organizaciones con exportaciones vencidas cuyo archivo hay que borrar (tarea diaria).
CREATE OR REPLACE FUNCTION app_organizations_with_expired_exports(p_now timestamptz)
  RETURNS TABLE (id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT DISTINCT e.organization_id FROM export_job e
   WHERE e.status = 'ready' AND e.expires_at < p_now
$$;
GRANT SELECT ON "export_job" TO crm_system;
CREATE POLICY system_expired ON "export_job" FOR SELECT TO crm_system USING (true);
ALTER FUNCTION app_organizations_with_expired_exports(timestamptz) OWNER TO crm_system;
GRANT EXECUTE ON FUNCTION app_organizations_with_expired_exports(timestamptz) TO crm_app;
