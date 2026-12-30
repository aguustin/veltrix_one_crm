-- E18 · Automatizaciones inteligentes (D36): puntuación de leads, riesgo de oportunidades,
-- umbrales de la organización y sugerencias descartadas.

-- AlterTable
ALTER TABLE "lead" ADD COLUMN "score" SMALLINT,
ADD COLUMN "priority" VARCHAR(10),
ADD COLUMN "score_reasons" JSONB,
ADD COLUMN "scored_at" TIMESTAMPTZ(6);

ALTER TABLE "opportunity" ADD COLUMN "at_risk" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "risk_reasons" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN "risk_since" TIMESTAMPTZ(6);

ALTER TABLE "org_settings" ADD COLUMN "intelligence" JSONB NOT NULL DEFAULT '{}';

ALTER TABLE "lead" ADD CONSTRAINT "lead_priority_check" CHECK ("priority" IN ('high', 'medium', 'low'));
ALTER TABLE "lead" ADD CONSTRAINT "lead_score_check" CHECK ("score" BETWEEN 0 AND 100);

-- CreateIndex
CREATE INDEX "lead_organization_id_priority_score_idx" ON "lead"("organization_id", "priority", "score" DESC);
CREATE INDEX "opportunity_at_risk_idx" ON "opportunity"("organization_id", "owner_id") WHERE "at_risk";

-- CreateTable
CREATE TABLE "suggestion_dismissal" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "entity_type" VARCHAR(20) NOT NULL,
    "entity_id" UUID NOT NULL,
    "key" VARCHAR(200) NOT NULL,
    "dismissed_by" UUID NOT NULL,
    "dismissed_at" TIMESTAMPTZ(6) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "suggestion_dismissal_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "suggestion_dismissal_organization_id_entity_type_entity_id_key_key" ON "suggestion_dismissal"("organization_id", "entity_type", "entity_id", "key");

GRANT SELECT, INSERT, UPDATE, DELETE ON "suggestion_dismissal" TO crm_app;
ALTER TABLE "suggestion_dismissal" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "suggestion_dismissal" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "suggestion_dismissal" TO crm_app
  USING (organization_id = (SELECT app_current_org()))
  WITH CHECK (organization_id = (SELECT app_current_org()));
