-- E11: automatizaciones comerciales (docs/implementacion.md §E11, docs/arquitectura.md §12).
-- Reglas versionadas, ejecuciones idempotentes por (versión, disparo, registro), secuencias de
-- seguimiento y grupos de reparto de leads (D20: sin ausencias). Los eventos de dominio guardan la
-- profundidad de encadenamiento para cortar ciclos entre reglas.

-- CreateEnum
CREATE TYPE "automation_entity" AS ENUM ('lead', 'party', 'opportunity', 'service');

-- CreateEnum
CREATE TYPE "automation_status" AS ENUM ('draft', 'active', 'paused', 'errored');

-- CreateEnum
CREATE TYPE "automation_run_status" AS ENUM ('queued', 'running', 'succeeded', 'skipped', 'failed');

-- CreateEnum
CREATE TYPE "automation_step_status" AS ENUM ('pending', 'succeeded', 'skipped', 'failed');

-- CreateEnum
CREATE TYPE "sequence_entity" AS ENUM ('lead', 'person', 'opportunity');

-- CreateEnum
CREATE TYPE "sequence_status" AS ENUM ('draft', 'active', 'paused');

-- CreateEnum
CREATE TYPE "sequence_enrollment_status" AS ENUM ('active', 'paused', 'completed', 'exited');

-- CreateEnum
CREATE TYPE "assignment_strategy" AS ENUM ('round_robin', 'weighted');

-- AlterTable
ALTER TABLE "notification" ADD COLUMN     "automation_rule_id" UUID;

-- AlterTable
ALTER TABLE "domain_event" ADD COLUMN     "automation_depth" SMALLINT NOT NULL DEFAULT 0,
ADD COLUMN     "automation_rule_id" UUID;

-- CreateTable
CREATE TABLE "automation_rule" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "name_key" VARCHAR(120) NOT NULL,
    "entity_type" "automation_entity" NOT NULL,
    "status" "automation_status" NOT NULL DEFAULT 'draft',
    "current_version_id" UUID,
    "owner_id" UUID NOT NULL,
    "consecutive_failures" INTEGER NOT NULL DEFAULT 0,
    "last_run_at" TIMESTAMPTZ(6),
    "paused_reason" VARCHAR(40),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "automation_rule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_rule_version" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "rule_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "trigger" JSONB NOT NULL,
    "conditions" JSONB NOT NULL DEFAULT '[]',
    "actions" JSONB NOT NULL,
    "options" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "automation_rule_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_run" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "rule_id" UUID NOT NULL,
    "rule_version_id" UUID NOT NULL,
    "trigger_key" VARCHAR(120) NOT NULL,
    "entity_type" "automation_entity" NOT NULL,
    "entity_id" UUID NOT NULL,
    "status" "automation_run_status" NOT NULL DEFAULT 'queued',
    "depth" SMALLINT NOT NULL DEFAULT 0,
    "skip_reason" VARCHAR(40),
    "error" JSONB,
    "started_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "automation_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_run_step" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "step_index" SMALLINT NOT NULL,
    "action_type" VARCHAR(40) NOT NULL,
    "status" "automation_step_status" NOT NULL DEFAULT 'pending',
    "due_at" TIMESTAMPTZ(6) NOT NULL,
    "attempts" SMALLINT NOT NULL DEFAULT 0,
    "result" JSONB,
    "error" VARCHAR(2000),
    "finished_at" TIMESTAMPTZ(6),

    CONSTRAINT "automation_run_step_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sequence" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "name_key" VARCHAR(120) NOT NULL,
    "entity_type" "sequence_entity" NOT NULL,
    "status" "sequence_status" NOT NULL DEFAULT 'draft',
    "exit_conditions" JSONB NOT NULL DEFAULT '[]',
    "send_window" JSONB NOT NULL,
    "owner_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "sequence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sequence_step" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "sequence_id" UUID NOT NULL,
    "step_index" SMALLINT NOT NULL,
    "wait_days" SMALLINT NOT NULL,
    "business_days" BOOLEAN NOT NULL DEFAULT true,
    "action_type" VARCHAR(40) NOT NULL,
    "config" JSONB NOT NULL,

    CONSTRAINT "sequence_step_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sequence_enrollment" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "sequence_id" UUID NOT NULL,
    "lead_id" UUID,
    "party_id" UUID,
    "opportunity_id" UUID,
    "status" "sequence_enrollment_status" NOT NULL DEFAULT 'active',
    "current_step" SMALLINT NOT NULL DEFAULT 0,
    "next_run_at" TIMESTAMPTZ(6),
    "exit_reason" VARCHAR(40),
    "last_error" VARCHAR(2000),
    "enrolled_by" UUID,
    "enrolled_by_rule" UUID,
    "enrolled_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(6),

    CONSTRAINT "sequence_enrollment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assignment_pool" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "strategy" "assignment_strategy" NOT NULL DEFAULT 'round_robin',
    "members" JSONB NOT NULL DEFAULT '[]',
    "cursor" INTEGER NOT NULL DEFAULT -1,
    "state" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "assignment_pool_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "automation_rule_organization_id_entity_type_status_idx" ON "automation_rule"("organization_id", "entity_type", "status");

-- CreateIndex
CREATE INDEX "automation_rule_organization_id_name_key_idx" ON "automation_rule"("organization_id", "name_key");

-- CreateIndex
CREATE UNIQUE INDEX "automation_rule_organization_id_id_key" ON "automation_rule"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "automation_rule_version_organization_id_id_key" ON "automation_rule_version"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "automation_rule_version_rule_id_version_key" ON "automation_rule_version"("rule_id", "version");

-- CreateIndex
CREATE INDEX "automation_run_organization_id_created_at_idx" ON "automation_run"("organization_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "automation_run_organization_id_rule_id_created_at_idx" ON "automation_run"("organization_id", "rule_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "automation_run_organization_id_status_created_at_idx" ON "automation_run"("organization_id", "status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "automation_run_organization_id_entity_id_idx" ON "automation_run"("organization_id", "entity_id");

-- CreateIndex
CREATE UNIQUE INDEX "automation_run_organization_id_id_key" ON "automation_run"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "automation_run_rule_version_id_trigger_key_entity_id_key" ON "automation_run"("rule_version_id", "trigger_key", "entity_id");

-- CreateIndex
CREATE INDEX "automation_run_step_organization_id_status_due_at_idx" ON "automation_run_step"("organization_id", "status", "due_at");

-- CreateIndex
CREATE UNIQUE INDEX "automation_run_step_organization_id_id_key" ON "automation_run_step"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "automation_run_step_run_id_step_index_key" ON "automation_run_step"("run_id", "step_index");

-- CreateIndex
CREATE INDEX "sequence_organization_id_status_idx" ON "sequence"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "sequence_organization_id_id_key" ON "sequence"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "sequence_step_organization_id_id_key" ON "sequence_step"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "sequence_step_sequence_id_step_index_key" ON "sequence_step"("sequence_id", "step_index");

-- CreateIndex
CREATE INDEX "sequence_enrollment_organization_id_status_next_run_at_idx" ON "sequence_enrollment"("organization_id", "status", "next_run_at");

-- CreateIndex
CREATE INDEX "sequence_enrollment_organization_id_sequence_id_status_idx" ON "sequence_enrollment"("organization_id", "sequence_id", "status");

-- CreateIndex
CREATE INDEX "sequence_enrollment_organization_id_lead_id_idx" ON "sequence_enrollment"("organization_id", "lead_id");

-- CreateIndex
CREATE INDEX "sequence_enrollment_organization_id_party_id_idx" ON "sequence_enrollment"("organization_id", "party_id");

-- CreateIndex
CREATE INDEX "sequence_enrollment_organization_id_opportunity_id_idx" ON "sequence_enrollment"("organization_id", "opportunity_id");

-- CreateIndex
CREATE UNIQUE INDEX "sequence_enrollment_organization_id_id_key" ON "sequence_enrollment"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "assignment_pool_organization_id_id_key" ON "assignment_pool"("organization_id", "id");

-- AddForeignKey
ALTER TABLE "automation_rule_version" ADD CONSTRAINT "automation_rule_version_organization_id_rule_id_fkey" FOREIGN KEY ("organization_id", "rule_id") REFERENCES "automation_rule"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "automation_run_step" ADD CONSTRAINT "automation_run_step_organization_id_run_id_fkey" FOREIGN KEY ("organization_id", "run_id") REFERENCES "automation_run"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sequence_step" ADD CONSTRAINT "sequence_step_organization_id_sequence_id_fkey" FOREIGN KEY ("organization_id", "sequence_id") REFERENCES "sequence"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sequence_enrollment" ADD CONSTRAINT "sequence_enrollment_organization_id_sequence_id_fkey" FOREIGN KEY ("organization_id", "sequence_id") REFERENCES "sequence"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;


-- Claves compuestas hacia tablas de la organización.
ALTER TABLE "automation_rule" ADD CONSTRAINT "automation_rule_owner_fkey"
  FOREIGN KEY ("organization_id", "owner_id") REFERENCES "member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "automation_run" ADD CONSTRAINT "automation_run_rule_fkey"
  FOREIGN KEY ("organization_id", "rule_id") REFERENCES "automation_rule"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "automation_run" ADD CONSTRAINT "automation_run_version_fkey"
  FOREIGN KEY ("organization_id", "rule_version_id") REFERENCES "automation_rule_version"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "sequence" ADD CONSTRAINT "sequence_owner_fkey"
  FOREIGN KEY ("organization_id", "owner_id") REFERENCES "member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "sequence_enrollment" ADD CONSTRAINT "sequence_enrollment_lead_fkey"
  FOREIGN KEY ("organization_id", "lead_id") REFERENCES "lead"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "sequence_enrollment" ADD CONSTRAINT "sequence_enrollment_party_fkey"
  FOREIGN KEY ("organization_id", "party_id") REFERENCES "party"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "sequence_enrollment" ADD CONSTRAINT "sequence_enrollment_opportunity_fkey"
  FOREIGN KEY ("organization_id", "opportunity_id") REFERENCES "opportunity"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "sequence_enrollment" ADD CONSTRAINT "sequence_enrollment_one_record_check"
  CHECK (num_nonnulls("lead_id", "party_id", "opportunity_id") = 1);
ALTER TABLE "sequence_enrollment" ADD CONSTRAINT "sequence_enrollment_active_check"
  CHECK ("status" <> 'active' OR "next_run_at" IS NOT NULL);
-- Una inscripción viva (activa o pausada) por secuencia y registro.
CREATE UNIQUE INDEX "sequence_enrollment_live_key" ON "sequence_enrollment"
  ("sequence_id", COALESCE("lead_id", "party_id", "opportunity_id"))
  WHERE "status" IN ('active', 'paused');
ALTER TABLE "sequence_step" ADD CONSTRAINT "sequence_step_action_check"
  CHECK ("action_type" IN ('create_task', 'send_email', 'notify'));
ALTER TABLE "sequence_step" ADD CONSTRAINT "sequence_step_wait_check" CHECK ("wait_days" BETWEEN 0 AND 365);
ALTER TABLE "automation_run" ADD CONSTRAINT "automation_run_depth_check" CHECK ("depth" BETWEEN 0 AND 10);
ALTER TABLE "notification" ADD CONSTRAINT "notification_automation_rule_fkey"
  FOREIGN KEY ("organization_id", "automation_rule_id") REFERENCES "automation_rule"("organization_id", "id")
  ON DELETE CASCADE ON UPDATE RESTRICT;
CREATE INDEX "notification_organization_id_automation_rule_id_idx" ON "notification"("organization_id", "automation_rule_id")
  WHERE "automation_rule_id" IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['automation_rule', 'automation_rule_version', 'automation_run',
                           'automation_run_step', 'sequence', 'sequence_step', 'sequence_enrollment',
                           'assignment_pool']
  LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO crm_app
         USING (organization_id = (SELECT app_current_org()))
         WITH CHECK (organization_id = (SELECT app_current_org()))', t);
  END LOOP;
  -- Lectura para app_organizations_with_automation_work().
  FOREACH t IN ARRAY ARRAY['automation_rule', 'automation_rule_version', 'automation_run',
                           'automation_run_step', 'sequence_enrollment']
  LOOP
    EXECUTE format('GRANT SELECT ON %I TO crm_system', t);
    EXECUTE format('CREATE POLICY system_access ON %I FOR SELECT TO crm_system USING (true)', t);
  END LOOP;
END $$;

-- Organizaciones con trabajo de automatizaciones: pasos con demora vencidos o ejecuciones encoladas
-- hace más de 2 minutos cuyo job se perdió ('steps'), inscripciones
-- con paso vencido ('sequences') o reglas activas por fecha o programación ('timed'). Sólo ids.
CREATE OR REPLACE FUNCTION app_organizations_with_automation_work(p_kind text, p_now timestamptz)
  RETURNS TABLE (organization_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT DISTINCT x.organization_id FROM (
    SELECT s.organization_id FROM automation_run_step s
     WHERE p_kind = 'steps' AND s.status = 'pending' AND s.due_at <= p_now
    UNION ALL
    SELECT r.organization_id FROM automation_run r
     WHERE p_kind = 'steps' AND r.status = 'queued' AND r.created_at <= p_now - interval '2 minutes'
    UNION ALL
    SELECT e.organization_id FROM sequence_enrollment e
     WHERE p_kind = 'sequences' AND e.status = 'active' AND e.next_run_at <= p_now
    UNION ALL
    SELECT r.organization_id FROM automation_rule r
      JOIN automation_rule_version v ON v.id = r.current_version_id
     WHERE p_kind = 'timed' AND r.status = 'active' AND r.deleted_at IS NULL
       AND v.trigger->>'type' IN ('date_relative', 'schedule')
  ) x JOIN organization_ref o ON o.id = x.organization_id AND o.status = 'active'
$$;
ALTER FUNCTION app_organizations_with_automation_work(text, timestamptz) OWNER TO crm_system;
REVOKE ALL ON FUNCTION app_organizations_with_automation_work(text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_organizations_with_automation_work(text, timestamptz) TO crm_app;
