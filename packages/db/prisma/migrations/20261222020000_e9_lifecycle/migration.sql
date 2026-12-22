-- E9: ciclo de vida y renovaciones (docs/implementacion.md §E9). Servicios contratados, períodos,
-- renovaciones, reglas de salud (D04) e historial de salud de los clientes.

CREATE TYPE "health_status" AS ENUM ('active', 'inactive', 'at_risk');
CREATE TYPE "service_status" AS ENUM ('active', 'expiring', 'expired', 'not_renewed', 'cancelled');
CREATE TYPE "renewal_mode" AS ENUM ('manual', 'automatic_informative');
CREATE TYPE "renewal_status" AS ENUM ('upcoming', 'in_progress', 'renewed', 'not_renewed', 'cancelled');

ALTER TABLE "org_settings"
  ADD COLUMN "renewal_pipeline_id" UUID,
  ADD COLUMN "renewal_notice_days" SMALLINT NOT NULL DEFAULT 30,
  ADD CONSTRAINT "org_settings_renewal_notice_days_check" CHECK ("renewal_notice_days" BETWEEN 0 AND 365);
ALTER TABLE "org_settings" ADD CONSTRAINT "org_settings_renewal_pipeline_fkey"
  FOREIGN KEY ("organization_id", "renewal_pipeline_id") REFERENCES "pipeline"("organization_id", "id")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "party"
  ADD COLUMN "health_status" "health_status",
  ADD COLUMN "health_is_manual" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "health_reason" JSONB,
  ADD COLUMN "health_updated_at" TIMESTAMPTZ(6);
CREATE INDEX "party_organization_id_health_status_idx" ON "party"("organization_id", "health_status")
  WHERE "health_status" IS NOT NULL;

CREATE TABLE "contracted_service" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "party_id" UUID NOT NULL,
    "product_id" UUID,
    "name" VARCHAR(300) NOT NULL,
    "name_key" VARCHAR(300) NOT NULL,
    "description" VARCHAR(4000),
    "origin_opportunity_id" UUID,
    "origin_proposal_line_id" UUID,
    "status" "service_status" NOT NULL DEFAULT 'active',
    "renewal_mode" "renewal_mode" NOT NULL DEFAULT 'manual',
    "renewal_notice_days" SMALLINT NOT NULL,
    "term_months" SMALLINT,
    "recurrence" "recurrence" NOT NULL,
    "recurring_amount" DECIMAL(18,2) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "current_term_id" UUID,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancel_reason_id" UUID,
    "cancel_comment" VARCHAR(2000),
    "owner_id" UUID NOT NULL,
    "team_id" UUID,
    "is_demo" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),
    "deleted_by" UUID,

    CONSTRAINT "contracted_service_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "contracted_service_amount_check" CHECK ("recurring_amount" >= 0),
    CONSTRAINT "contracted_service_notice_check" CHECK ("renewal_notice_days" BETWEEN 0 AND 365),
    CONSTRAINT "contracted_service_term_check" CHECK ("term_months" IS NULL OR "term_months" BETWEEN 1 AND 120),
    -- La renovación automática necesita saber cuánto dura el período siguiente.
    CONSTRAINT "contracted_service_auto_term_check"
      CHECK ("renewal_mode" = 'manual' OR "term_months" IS NOT NULL),
    CONSTRAINT "contracted_service_cancel_check" CHECK (("status" = 'cancelled') = ("cancelled_at" IS NOT NULL))
);
CREATE UNIQUE INDEX "contracted_service_organization_id_id_key" ON "contracted_service"("organization_id", "id");
CREATE INDEX "contracted_service_organization_id_party_id_idx" ON "contracted_service"("organization_id", "party_id");
CREATE INDEX "contracted_service_organization_id_status_idx" ON "contracted_service"("organization_id", "status");
CREATE INDEX "contracted_service_organization_id_owner_id_idx" ON "contracted_service"("organization_id", "owner_id");
CREATE INDEX "contracted_service_organization_id_name_key_id_idx" ON "contracted_service"("organization_id", "name_key", "id");
ALTER TABLE "contracted_service" ADD CONSTRAINT "contracted_service_party_fkey"
  FOREIGN KEY ("organization_id", "party_id") REFERENCES "party"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "contracted_service" ADD CONSTRAINT "contracted_service_product_fkey"
  FOREIGN KEY ("organization_id", "product_id") REFERENCES "product"("organization_id", "id") ON DELETE SET NULL ("product_id") ON UPDATE RESTRICT;
ALTER TABLE "contracted_service" ADD CONSTRAINT "contracted_service_origin_opportunity_fkey"
  FOREIGN KEY ("organization_id", "origin_opportunity_id") REFERENCES "opportunity"("organization_id", "id") ON DELETE SET NULL ("origin_opportunity_id") ON UPDATE RESTRICT;
ALTER TABLE "contracted_service" ADD CONSTRAINT "contracted_service_origin_line_fkey"
  FOREIGN KEY ("organization_id", "origin_proposal_line_id") REFERENCES "proposal_line"("organization_id", "id") ON DELETE SET NULL ("origin_proposal_line_id") ON UPDATE RESTRICT;
ALTER TABLE "contracted_service" ADD CONSTRAINT "contracted_service_cancel_reason_fkey"
  FOREIGN KEY ("organization_id", "cancel_reason_id") REFERENCES "list_value"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "contracted_service" ADD CONSTRAINT "contracted_service_owner_fkey"
  FOREIGN KEY ("organization_id", "owner_id") REFERENCES "member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "contracted_service" ADD CONSTRAINT "contracted_service_team_fkey"
  FOREIGN KEY ("organization_id", "team_id") REFERENCES "team"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TABLE "service_term" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "contracted_service_id" UUID NOT NULL,
    "term_number" INTEGER NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE,
    "amount" DECIMAL(18,2) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "amount_base" DECIMAL(18,2),
    "fx_rate" DECIMAL(20,10),
    "renewal_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "service_term_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "service_term_dates_check" CHECK ("end_date" IS NULL OR "end_date" >= "start_date"),
    CONSTRAINT "service_term_amount_check" CHECK ("amount" >= 0)
);
CREATE UNIQUE INDEX "service_term_organization_id_id_key" ON "service_term"("organization_id", "id");
CREATE UNIQUE INDEX "service_term_contracted_service_id_term_number_key" ON "service_term"("contracted_service_id", "term_number");
CREATE INDEX "service_term_organization_id_end_date_idx" ON "service_term"("organization_id", "end_date");
ALTER TABLE "service_term" ADD CONSTRAINT "service_term_service_fkey"
  FOREIGN KEY ("organization_id", "contracted_service_id") REFERENCES "contracted_service"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
-- Los períodos de un servicio no se superponen (btree_gist, creada en E6).
ALTER TABLE "service_term" ADD CONSTRAINT "service_term_no_overlap" EXCLUDE USING gist (
  "contracted_service_id" WITH =, daterange("start_date", "end_date", '[]') WITH &&
);
ALTER TABLE "contracted_service" ADD CONSTRAINT "contracted_service_current_term_fkey"
  FOREIGN KEY ("organization_id", "current_term_id") REFERENCES "service_term"("organization_id", "id")
  ON DELETE SET NULL ("current_term_id") ON UPDATE RESTRICT DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE "renewal" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "contracted_service_id" UUID NOT NULL,
    "term_id" UUID NOT NULL,
    "due_date" DATE NOT NULL,
    "status" "renewal_status" NOT NULL DEFAULT 'upcoming',
    "opportunity_id" UUID,
    "new_term_id" UUID,
    "outcome_reason_id" UUID,
    "outcome_comment" VARCHAR(2000),
    "is_automatic" BOOLEAN NOT NULL DEFAULT false,
    "notice_sent_at" TIMESTAMPTZ(6),
    "decided_at" TIMESTAMPTZ(6),
    "decided_by" UUID,
    "owner_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "renewal_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "renewal_renewed_check" CHECK (("status" = 'renewed') = ("new_term_id" IS NOT NULL)),
    CONSTRAINT "renewal_decided_check"
      CHECK (("status" IN ('renewed', 'not_renewed', 'cancelled')) = ("decided_at" IS NOT NULL))
);
CREATE UNIQUE INDEX "renewal_term_id_key" ON "renewal"("term_id");
CREATE UNIQUE INDEX "renewal_organization_id_id_key" ON "renewal"("organization_id", "id");
CREATE INDEX "renewal_organization_id_status_due_date_idx" ON "renewal"("organization_id", "status", "due_date");
CREATE INDEX "renewal_organization_id_contracted_service_id_idx" ON "renewal"("organization_id", "contracted_service_id");
CREATE INDEX "renewal_organization_id_decided_at_idx" ON "renewal"("organization_id", "decided_at");
-- Una oportunidad gestiona a lo sumo una renovación.
CREATE UNIQUE INDEX "renewal_opportunity_id_key" ON "renewal"("opportunity_id") WHERE "opportunity_id" IS NOT NULL;
ALTER TABLE "renewal" ADD CONSTRAINT "renewal_service_fkey"
  FOREIGN KEY ("organization_id", "contracted_service_id") REFERENCES "contracted_service"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "renewal" ADD CONSTRAINT "renewal_term_fkey"
  FOREIGN KEY ("organization_id", "term_id") REFERENCES "service_term"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "renewal" ADD CONSTRAINT "renewal_new_term_fkey"
  FOREIGN KEY ("organization_id", "new_term_id") REFERENCES "service_term"("organization_id", "id") ON DELETE NO ACTION ON UPDATE RESTRICT DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE "renewal" ADD CONSTRAINT "renewal_opportunity_fkey"
  FOREIGN KEY ("organization_id", "opportunity_id") REFERENCES "opportunity"("organization_id", "id") ON DELETE SET NULL ("opportunity_id") ON UPDATE RESTRICT;
ALTER TABLE "renewal" ADD CONSTRAINT "renewal_outcome_reason_fkey"
  FOREIGN KEY ("organization_id", "outcome_reason_id") REFERENCES "list_value"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "renewal" ADD CONSTRAINT "renewal_owner_fkey"
  FOREIGN KEY ("organization_id", "owner_id") REFERENCES "member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "service_term" ADD CONSTRAINT "service_term_renewal_fkey"
  FOREIGN KEY ("organization_id", "renewal_id") REFERENCES "renewal"("organization_id", "id") ON DELETE SET NULL ("renewal_id") ON UPDATE RESTRICT DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE "opportunity" ADD COLUMN "renewal_id" UUID;
ALTER TABLE "opportunity" ADD CONSTRAINT "opportunity_renewal_fkey"
  FOREIGN KEY ("organization_id", "renewal_id") REFERENCES "renewal"("organization_id", "id") ON DELETE SET NULL ("renewal_id") ON UPDATE RESTRICT;
CREATE INDEX "opportunity_organization_id_renewal_id_idx" ON "opportunity"("organization_id", "renewal_id")
  WHERE "renewal_id" IS NOT NULL;

-- Avisos de renovación: enlazan al servicio.
ALTER TABLE "notification" ADD COLUMN "service_id" UUID;
ALTER TABLE "notification" ADD CONSTRAINT "notification_service_fkey"
  FOREIGN KEY ("organization_id", "service_id") REFERENCES "contracted_service"("organization_id", "id")
  ON DELETE CASCADE ON UPDATE RESTRICT;
CREATE INDEX "notification_organization_id_service_id_idx" ON "notification"("organization_id", "service_id")
  WHERE "service_id" IS NOT NULL;

CREATE TABLE "health_rule_set" (
    "organization_id" UUID NOT NULL,
    "rules" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "health_rule_set_pkey" PRIMARY KEY ("organization_id")
);
ALTER TABLE "health_rule_set" ADD CONSTRAINT "health_rule_set_organization_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organization_ref"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TABLE "party_health_history" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "party_id" UUID NOT NULL,
    "from_status" "health_status",
    "to_status" "health_status",
    "reason" JSONB NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    "changed_by" UUID,

    CONSTRAINT "party_health_history_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "party_health_history_organization_id_party_id_changed_at_idx"
  ON "party_health_history"("organization_id", "party_id", "changed_at" DESC);
CREATE INDEX "party_health_history_organization_id_changed_at_idx"
  ON "party_health_history"("organization_id", "changed_at");
ALTER TABLE "party_health_history" ADD CONSTRAINT "party_health_history_party_fkey"
  FOREIGN KEY ("organization_id", "party_id") REFERENCES "party"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['contracted_service', 'service_term', 'renewal', 'health_rule_set', 'party_health_history']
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
