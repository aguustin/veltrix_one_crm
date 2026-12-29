-- E12: objetivos, pronóstico (snapshots y ajustes de supervisión), reportes guardados y tableros por rol.

-- CreateEnum
CREATE TYPE "goal_metric" AS ENUM ('won_amount', 'won_count', 'new_opportunities', 'leads_converted', 'activities_completed', 'renewals_amount');

-- CreateEnum
CREATE TYPE "goal_period_type" AS ENUM ('month', 'quarter', 'year', 'custom');

-- CreateEnum
CREATE TYPE "goal_team_attribution" AS ENUM ('record_team', 'members');

-- AlterTable
ALTER TABLE "dashboard_layout" ADD COLUMN     "role_id" UUID,
ADD COLUMN     "updated_by" UUID,
ALTER COLUMN "member_id" DROP NOT NULL;

-- CreateTable
CREATE TABLE "goal" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "metric" "goal_metric" NOT NULL,
    "period_type" "goal_period_type" NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "target_value" DECIMAL(18,2) NOT NULL,
    "currency" VARCHAR(3),
    "owner_id" UUID,
    "team_id" UUID,
    "team_attribution" "goal_team_attribution",
    "filters" JSONB NOT NULL DEFAULT '{}',
    "recurring" BOOLEAN NOT NULL DEFAULT false,
    "series_id" UUID,
    "created_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "goal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "goal_progress_snapshot" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "goal_id" UUID NOT NULL,
    "snapshot_date" DATE NOT NULL,
    "actual_value" DECIMAL(18,2) NOT NULL,
    "expected_value" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "goal_progress_snapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "forecast_snapshot" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "snapshot_date" DATE NOT NULL,
    "period_type" VARCHAR(10) NOT NULL,
    "period_start" DATE NOT NULL,
    "owner_id" UUID NOT NULL,
    "team_id" UUID,
    "pipeline_id" UUID NOT NULL,
    "deal_type" "deal_type" NOT NULL,
    "won_base" DECIMAL(18,2) NOT NULL,
    "commit_base" DECIMAL(18,2) NOT NULL,
    "weighted_base" DECIMAL(18,2) NOT NULL,
    "pipeline_base" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "forecast_snapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "forecast_adjustment" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "period_type" VARCHAR(10) NOT NULL,
    "period_start" DATE NOT NULL,
    "owner_id" UUID,
    "team_id" UUID,
    "amount" DECIMAL(18,2),
    "comment" VARCHAR(500) NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "forecast_adjustment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "saved_report" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "definition" JSONB NOT NULL,
    "owner_id" UUID NOT NULL,
    "visibility" VARCHAR(10) NOT NULL,
    "team_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "saved_report_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "goal_organization_id_period_start_period_end_idx" ON "goal"("organization_id", "period_start", "period_end");

-- CreateIndex
CREATE INDEX "goal_organization_id_owner_id_idx" ON "goal"("organization_id", "owner_id");

-- CreateIndex
CREATE INDEX "goal_organization_id_team_id_idx" ON "goal"("organization_id", "team_id");

-- CreateIndex
CREATE UNIQUE INDEX "goal_organization_id_id_key" ON "goal"("organization_id", "id");

-- CreateIndex
CREATE INDEX "goal_progress_snapshot_organization_id_snapshot_date_idx" ON "goal_progress_snapshot"("organization_id", "snapshot_date");

-- CreateIndex
CREATE UNIQUE INDEX "goal_progress_snapshot_goal_id_snapshot_date_key" ON "goal_progress_snapshot"("goal_id", "snapshot_date");

-- CreateIndex
CREATE INDEX "forecast_snapshot_organization_id_period_type_period_start__idx" ON "forecast_snapshot"("organization_id", "period_type", "period_start", "snapshot_date");

-- CreateIndex
CREATE INDEX "forecast_adjustment_organization_id_period_type_period_star_idx" ON "forecast_adjustment"("organization_id", "period_type", "period_start", "created_at" DESC);

-- CreateIndex
CREATE INDEX "saved_report_organization_id_owner_id_idx" ON "saved_report"("organization_id", "owner_id");

-- CreateIndex
CREATE UNIQUE INDEX "saved_report_organization_id_id_key" ON "saved_report"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "dashboard_layout_organization_id_role_id_key" ON "dashboard_layout"("organization_id", "role_id");

-- AddForeignKey
ALTER TABLE "dashboard_layout" ADD CONSTRAINT "dashboard_layout_organization_id_role_id_fkey" FOREIGN KEY ("organization_id", "role_id") REFERENCES "role"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "goal_progress_snapshot" ADD CONSTRAINT "goal_progress_snapshot_organization_id_goal_id_fkey" FOREIGN KEY ("organization_id", "goal_id") REFERENCES "goal"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;


-- Reglas que Prisma no expresa.
ALTER TABLE "dashboard_layout" ADD CONSTRAINT "dashboard_layout_owner_check"
  CHECK (num_nonnulls("member_id", "role_id") = 1);
ALTER TABLE "goal" ADD CONSTRAINT "goal_assignee_check"
  CHECK (num_nonnulls("owner_id", "team_id") = 1);
ALTER TABLE "goal" ADD CONSTRAINT "goal_attribution_check"
  CHECK (("team_id" IS NULL) = ("team_attribution" IS NULL));
ALTER TABLE "goal" ADD CONSTRAINT "goal_period_check" CHECK ("period_end" >= "period_start");
ALTER TABLE "goal" ADD CONSTRAINT "goal_target_check" CHECK ("target_value" > 0);
-- Una serie recurrente tiene un solo objetivo por período: el job que crea el siguiente es idempotente.
CREATE UNIQUE INDEX "goal_series_period_key" ON "goal"("series_id", "period_start")
  WHERE "series_id" IS NOT NULL AND "deleted_at" IS NULL;
ALTER TABLE "forecast_snapshot" ADD CONSTRAINT "forecast_snapshot_period_check"
  CHECK ("period_type" IN ('month', 'quarter'));
ALTER TABLE "forecast_adjustment" ADD CONSTRAINT "forecast_adjustment_period_check"
  CHECK ("period_type" IN ('month', 'quarter'));
ALTER TABLE "forecast_adjustment" ADD CONSTRAINT "forecast_adjustment_group_check"
  CHECK (num_nonnulls("owner_id", "team_id") = 1);
ALTER TABLE "saved_report" ADD CONSTRAINT "saved_report_visibility_check"
  CHECK ("visibility" IN ('private', 'team', 'org') AND ("visibility" <> 'team' OR "team_id" IS NOT NULL));

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['goal', 'goal_progress_snapshot', 'forecast_snapshot',
                           'forecast_adjustment', 'saved_report']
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
