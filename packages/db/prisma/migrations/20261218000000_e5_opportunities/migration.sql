-- E5: oportunidades y pipelines (docs/implementacion.md §E5).
-- CreateEnum
CREATE TYPE "stage_category" AS ENUM ('open', 'won', 'lost');

-- CreateEnum
CREATE TYPE "opportunity_status" AS ENUM ('open', 'won', 'lost');

-- CreateEnum
CREATE TYPE "deal_type" AS ENUM ('new_business', 'renewal', 'upsell', 'cross_sell');


-- AlterTable
ALTER TABLE "activity_link" ADD COLUMN     "opportunity_id" UUID;

-- AlterTable
ALTER TABLE "file_link" ADD COLUMN     "opportunity_id" UUID;

-- AlterTable
ALTER TABLE "lead" ADD COLUMN     "converted_opportunity_id" UUID;

-- AlterTable
ALTER TABLE "note_link" ADD COLUMN     "opportunity_id" UUID;

-- AlterTable
ALTER TABLE "notification" ADD COLUMN     "opportunity_id" UUID;

-- AlterTable
ALTER TABLE "tag_assignment" ADD COLUMN     "opportunity_id" UUID;

-- AlterTable
ALTER TABLE "timeline_entry_link" ADD COLUMN     "opportunity_id" UUID;

-- CreateTable
CREATE TABLE "pipeline" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" JSONB NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "sort" INTEGER NOT NULL,
    "archived_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "pipeline_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pipeline_team" (
    "organization_id" UUID NOT NULL,
    "pipeline_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,

    CONSTRAINT "pipeline_team_pkey" PRIMARY KEY ("pipeline_id","team_id")
);

-- CreateTable
CREATE TABLE "pipeline_stage" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "pipeline_id" UUID NOT NULL,
    "name" JSONB NOT NULL,
    "sort" INTEGER NOT NULL,
    "category" "stage_category" NOT NULL,
    "probability" SMALLINT NOT NULL,
    "stall_after_days" INTEGER,
    "is_commit" BOOLEAN NOT NULL DEFAULT false,
    "color" VARCHAR(20),
    "archived_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "pipeline_stage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "opportunity" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(300) NOT NULL,
    "name_key" VARCHAR(300) NOT NULL,
    "party_id" UUID NOT NULL,
    "primary_contact_id" UUID,
    "pipeline_id" UUID NOT NULL,
    "stage_id" UUID NOT NULL,
    "status" "opportunity_status" NOT NULL DEFAULT 'open',
    "deal_type" "deal_type" NOT NULL DEFAULT 'new_business',
    "amount" DECIMAL(18,2),
    "currency" CHAR(3),
    "amount_base" DECIMAL(18,2),
    "fx_rate" DECIMAL(20,10),
    "probability_override" SMALLINT,
    "expected_close_date" DATE,
    "closed_at" TIMESTAMPTZ(6),
    "closed_by" UUID,
    "lost_reason_id" UUID,
    "close_comment" VARCHAR(2000),
    "source_id" UUID,
    "source_lead_id" UUID,
    "stage_entered_at" TIMESTAMPTZ(6) NOT NULL,
    "is_stalled" BOOLEAN NOT NULL DEFAULT false,
    "stalled_since" TIMESTAMPTZ(6),
    "owner_at_close_id" UUID,
    "team_at_close_id" UUID,
    "owner_id" UUID NOT NULL,
    "team_id" UUID,
    "custom_fields" JSONB NOT NULL DEFAULT '{}',
    "last_interaction_at" TIMESTAMPTZ(6),
    "next_activity_at" TIMESTAMPTZ(6),
    "is_demo" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),
    "deleted_by" UUID,

    CONSTRAINT "opportunity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "opportunity_contact" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "opportunity_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "role_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "opportunity_contact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "opportunity_stage_history" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "opportunity_id" UUID NOT NULL,
    "pipeline_id" UUID NOT NULL,
    "from_stage_id" UUID,
    "to_stage_id" UUID NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    "changed_by" UUID,
    "seconds_in_previous_stage" INTEGER,
    "amount_base_at_change" DECIMAL(18,2),

    CONSTRAINT "opportunity_stage_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pipeline_organization_id_sort_idx" ON "pipeline"("organization_id", "sort");

-- CreateIndex
CREATE UNIQUE INDEX "pipeline_organization_id_id_key" ON "pipeline"("organization_id", "id");

-- CreateIndex
CREATE INDEX "pipeline_team_organization_id_team_id_idx" ON "pipeline_team"("organization_id", "team_id");

-- CreateIndex
CREATE INDEX "pipeline_stage_organization_id_pipeline_id_sort_idx" ON "pipeline_stage"("organization_id", "pipeline_id", "sort");

-- CreateIndex
CREATE UNIQUE INDEX "pipeline_stage_organization_id_id_key" ON "pipeline_stage"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "pipeline_stage_organization_id_pipeline_id_id_key" ON "pipeline_stage"("organization_id", "pipeline_id", "id");

-- CreateIndex
CREATE INDEX "opportunity_organization_id_pipeline_id_stage_id_status_idx" ON "opportunity"("organization_id", "pipeline_id", "stage_id", "status");

-- CreateIndex
CREATE INDEX "opportunity_organization_id_owner_id_status_idx" ON "opportunity"("organization_id", "owner_id", "status");

-- CreateIndex
CREATE INDEX "opportunity_organization_id_party_id_idx" ON "opportunity"("organization_id", "party_id");

-- CreateIndex
CREATE INDEX "opportunity_organization_id_status_expected_close_date_idx" ON "opportunity"("organization_id", "status", "expected_close_date");

-- CreateIndex
CREATE INDEX "opportunity_organization_id_status_closed_at_idx" ON "opportunity"("organization_id", "status", "closed_at");

-- CreateIndex
CREATE INDEX "opportunity_organization_id_name_key_id_idx" ON "opportunity"("organization_id", "name_key", "id");

-- CreateIndex
CREATE INDEX "opportunity_organization_id_created_at_id_idx" ON "opportunity"("organization_id", "created_at" DESC, "id");

-- CreateIndex
CREATE INDEX "opportunity_organization_id_updated_at_id_idx" ON "opportunity"("organization_id", "updated_at" DESC, "id");

-- CreateIndex
CREATE INDEX "opportunity_organization_id_deleted_at_idx" ON "opportunity"("organization_id", "deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "opportunity_organization_id_id_key" ON "opportunity"("organization_id", "id");

-- CreateIndex
CREATE INDEX "opportunity_contact_organization_id_person_id_idx" ON "opportunity_contact"("organization_id", "person_id");

-- CreateIndex
CREATE UNIQUE INDEX "opportunity_contact_opportunity_id_person_id_key" ON "opportunity_contact"("opportunity_id", "person_id");

-- CreateIndex
CREATE INDEX "opportunity_stage_history_organization_id_opportunity_id_ch_idx" ON "opportunity_stage_history"("organization_id", "opportunity_id", "changed_at");

-- CreateIndex
CREATE INDEX "opportunity_stage_history_organization_id_pipeline_id_chang_idx" ON "opportunity_stage_history"("organization_id", "pipeline_id", "changed_at");

-- CreateIndex
CREATE INDEX "activity_link_organization_id_opportunity_id_idx" ON "activity_link"("organization_id", "opportunity_id");

-- CreateIndex
CREATE UNIQUE INDEX "activity_link_activity_id_opportunity_id_key" ON "activity_link"("activity_id", "opportunity_id");

-- CreateIndex
CREATE INDEX "file_link_organization_id_opportunity_id_idx" ON "file_link"("organization_id", "opportunity_id");

-- CreateIndex
CREATE UNIQUE INDEX "file_link_file_id_opportunity_id_key" ON "file_link"("file_id", "opportunity_id");

-- CreateIndex
CREATE INDEX "note_link_organization_id_opportunity_id_idx" ON "note_link"("organization_id", "opportunity_id");

-- CreateIndex
CREATE UNIQUE INDEX "note_link_note_id_opportunity_id_key" ON "note_link"("note_id", "opportunity_id");

-- CreateIndex
CREATE INDEX "tag_assignment_organization_id_opportunity_id_idx" ON "tag_assignment"("organization_id", "opportunity_id");

-- CreateIndex
CREATE UNIQUE INDEX "tag_assignment_tag_id_opportunity_id_key" ON "tag_assignment"("tag_id", "opportunity_id");

-- CreateIndex
CREATE INDEX "timeline_entry_link_organization_id_opportunity_id_occurred_idx" ON "timeline_entry_link"("organization_id", "opportunity_id", "occurred_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "timeline_entry_link_entry_id_occurred_at_opportunity_id_key" ON "timeline_entry_link"("entry_id", "occurred_at", "opportunity_id");

-- AddForeignKey
ALTER TABLE "tag_assignment" ADD CONSTRAINT "tag_assignment_organization_id_opportunity_id_fkey" FOREIGN KEY ("organization_id", "opportunity_id") REFERENCES "opportunity"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "note_link" ADD CONSTRAINT "note_link_organization_id_opportunity_id_fkey" FOREIGN KEY ("organization_id", "opportunity_id") REFERENCES "opportunity"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "file_link" ADD CONSTRAINT "file_link_organization_id_opportunity_id_fkey" FOREIGN KEY ("organization_id", "opportunity_id") REFERENCES "opportunity"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "timeline_entry_link" ADD CONSTRAINT "timeline_entry_link_organization_id_opportunity_id_fkey" FOREIGN KEY ("organization_id", "opportunity_id") REFERENCES "opportunity"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "activity_link" ADD CONSTRAINT "activity_link_organization_id_opportunity_id_fkey" FOREIGN KEY ("organization_id", "opportunity_id") REFERENCES "opportunity"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "notification" ADD CONSTRAINT "notification_organization_id_opportunity_id_fkey" FOREIGN KEY ("organization_id", "opportunity_id") REFERENCES "opportunity"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "lead" ADD CONSTRAINT "lead_organization_id_converted_opportunity_id_fkey" FOREIGN KEY ("organization_id", "converted_opportunity_id") REFERENCES "opportunity"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "pipeline_team" ADD CONSTRAINT "pipeline_team_organization_id_pipeline_id_fkey" FOREIGN KEY ("organization_id", "pipeline_id") REFERENCES "pipeline"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "pipeline_team" ADD CONSTRAINT "pipeline_team_organization_id_team_id_fkey" FOREIGN KEY ("organization_id", "team_id") REFERENCES "team"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "pipeline_stage" ADD CONSTRAINT "pipeline_stage_organization_id_pipeline_id_fkey" FOREIGN KEY ("organization_id", "pipeline_id") REFERENCES "pipeline"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "opportunity" ADD CONSTRAINT "opportunity_organization_id_party_id_fkey" FOREIGN KEY ("organization_id", "party_id") REFERENCES "party"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "opportunity" ADD CONSTRAINT "opportunity_organization_id_primary_contact_id_fkey" FOREIGN KEY ("organization_id", "primary_contact_id") REFERENCES "party"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "opportunity" ADD CONSTRAINT "opportunity_organization_id_pipeline_id_fkey" FOREIGN KEY ("organization_id", "pipeline_id") REFERENCES "pipeline"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "opportunity" ADD CONSTRAINT "opportunity_organization_id_pipeline_id_stage_id_fkey" FOREIGN KEY ("organization_id", "pipeline_id", "stage_id") REFERENCES "pipeline_stage"("organization_id", "pipeline_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "opportunity" ADD CONSTRAINT "opportunity_organization_id_owner_id_fkey" FOREIGN KEY ("organization_id", "owner_id") REFERENCES "member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "opportunity" ADD CONSTRAINT "opportunity_organization_id_team_id_fkey" FOREIGN KEY ("organization_id", "team_id") REFERENCES "team"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "opportunity" ADD CONSTRAINT "opportunity_organization_id_lost_reason_id_fkey" FOREIGN KEY ("organization_id", "lost_reason_id") REFERENCES "list_value"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "opportunity" ADD CONSTRAINT "opportunity_organization_id_source_id_fkey" FOREIGN KEY ("organization_id", "source_id") REFERENCES "list_value"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "opportunity" ADD CONSTRAINT "opportunity_organization_id_source_lead_id_fkey" FOREIGN KEY ("organization_id", "source_lead_id") REFERENCES "lead"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "opportunity_contact" ADD CONSTRAINT "opportunity_contact_organization_id_opportunity_id_fkey" FOREIGN KEY ("organization_id", "opportunity_id") REFERENCES "opportunity"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "opportunity_contact" ADD CONSTRAINT "opportunity_contact_organization_id_person_id_fkey" FOREIGN KEY ("organization_id", "person_id") REFERENCES "party"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "opportunity_contact" ADD CONSTRAINT "opportunity_contact_organization_id_role_id_fkey" FOREIGN KEY ("organization_id", "role_id") REFERENCES "list_value"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "opportunity_stage_history" ADD CONSTRAINT "opportunity_stage_history_organization_id_opportunity_id_fkey" FOREIGN KEY ("organization_id", "opportunity_id") REFERENCES "opportunity"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "opportunity_stage_history" ADD CONSTRAINT "opportunity_stage_history_organization_id_pipeline_id_fkey" FOREIGN KEY ("organization_id", "pipeline_id") REFERENCES "pipeline"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "opportunity_stage_history" ADD CONSTRAINT "opportunity_stage_history_organization_id_from_stage_id_fkey" FOREIGN KEY ("organization_id", "from_stage_id") REFERENCES "pipeline_stage"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "opportunity_stage_history" ADD CONSTRAINT "opportunity_stage_history_organization_id_to_stage_id_fkey" FOREIGN KEY ("organization_id", "to_stage_id") REFERENCES "pipeline_stage"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ── Un único registro por vínculo: cliente, lead u oportunidad (docs/modelo-datos.md §1.3) ──
ALTER TABLE "note_link" DROP CONSTRAINT "note_link_one_record",
  ADD CONSTRAINT "note_link_one_record" CHECK (num_nonnulls("party_id", "lead_id", "opportunity_id") = 1);
ALTER TABLE "file_link" DROP CONSTRAINT "file_link_one_record",
  ADD CONSTRAINT "file_link_one_record" CHECK (num_nonnulls("party_id", "lead_id", "opportunity_id") = 1);
ALTER TABLE "tag_assignment" DROP CONSTRAINT "tag_assignment_one_record",
  ADD CONSTRAINT "tag_assignment_one_record" CHECK (num_nonnulls("party_id", "lead_id", "opportunity_id") = 1);
ALTER TABLE "activity_link" DROP CONSTRAINT "activity_link_one_record",
  ADD CONSTRAINT "activity_link_one_record" CHECK (num_nonnulls("party_id", "lead_id", "opportunity_id") = 1);
ALTER TABLE "timeline_entry_link" DROP CONSTRAINT "timeline_entry_link_one_record",
  ADD CONSTRAINT "timeline_entry_link_one_record" CHECK (num_nonnulls("party_id", "lead_id", "opportunity_id") = 1);

-- ── Invariantes de pipelines y etapas ──────────────────────────
CREATE UNIQUE INDEX "pipeline_one_default" ON "pipeline"("organization_id") WHERE "is_default";
ALTER TABLE "pipeline" ADD CONSTRAINT "pipeline_default_active" CHECK (NOT "is_default" OR "archived_at" IS NULL);
-- Una sola etapa ganada y una perdida vigentes por pipeline.
CREATE UNIQUE INDEX "pipeline_stage_one_closing" ON "pipeline_stage"("pipeline_id", "category")
  WHERE "category" <> 'open' AND "archived_at" IS NULL;
ALTER TABLE "pipeline_stage" ADD CONSTRAINT "pipeline_stage_probability" CHECK (
  "probability" BETWEEN 0 AND 100
  AND ("category" <> 'won' OR "probability" = 100)
  AND ("category" <> 'lost' OR "probability" = 0));
ALTER TABLE "pipeline_stage" ADD CONSTRAINT "pipeline_stage_stall_positive" CHECK ("stall_after_days" IS NULL OR "stall_after_days" > 0);
ALTER TABLE "pipeline_stage" ADD CONSTRAINT "pipeline_stage_commit_open" CHECK (NOT "is_commit" OR "category" = 'open');

-- ── Invariantes de oportunidades ───────────────────────────────
ALTER TABLE "opportunity" ADD CONSTRAINT "opportunity_closed_has_date" CHECK ("status" = 'open' OR "closed_at" IS NOT NULL);
ALTER TABLE "opportunity" ADD CONSTRAINT "opportunity_open_not_closed" CHECK ("status" <> 'open' OR ("closed_at" IS NULL AND "owner_at_close_id" IS NULL));
ALTER TABLE "opportunity" ADD CONSTRAINT "opportunity_lost_has_reason" CHECK ("status" <> 'lost' OR "lost_reason_id" IS NOT NULL);
ALTER TABLE "opportunity" ADD CONSTRAINT "opportunity_amount" CHECK ("amount" IS NULL OR ("amount" >= 0 AND "currency" IS NOT NULL));
ALTER TABLE "opportunity" ADD CONSTRAINT "opportunity_probability" CHECK ("probability_override" IS NULL OR "probability_override" BETWEEN 0 AND 100);

-- ── Aislamiento por organización ───────────────────────────────
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pipeline', 'pipeline_team', 'pipeline_stage', 'opportunity', 'opportunity_contact', 'opportunity_stage_history'] LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO crm_app '
      'USING (organization_id = (SELECT app_current_org())) '
      'WITH CHECK (organization_id = (SELECT app_current_org()))', t);
  END LOOP;
END
$$;
-- El historial de etapas es inmutable.
REVOKE UPDATE ON "opportunity_stage_history" FROM crm_app;

-- ── Pipeline inicial (aprobado el 2026-12-17) ──────────────────
-- Las organizaciones nuevas lo reciben al aprovisionarse.
INSERT INTO "pipeline" ("id", "organization_id", "name", "is_default", "sort", "updated_at")
SELECT gen_random_uuid(), o."id", '{"es":"Ventas","en":"Sales"}'::jsonb, true, 1, now()
  FROM "organization_ref" o
 WHERE o."provisioned_at" IS NOT NULL;

INSERT INTO "pipeline_stage" ("id", "organization_id", "pipeline_id", "name", "sort", "category", "probability", "stall_after_days", "is_commit", "color", "updated_at")
SELECT gen_random_uuid(), p."organization_id", p."id", s."name"::jsonb, s."sort", s."category"::stage_category, s."probability", s."stall", s."commit", s."color", now()
  FROM "pipeline" p
 CROSS JOIN (VALUES
   ('{"es":"Calificación","en":"Qualification"}', 1, 'open', 10, 14, false, 'blue'),
   ('{"es":"Necesidad confirmada","en":"Needs confirmed"}', 2, 'open', 30, 21, false, 'cyan'),
   ('{"es":"Propuesta enviada","en":"Proposal sent"}', 3, 'open', 60, 21, false, 'violet'),
   ('{"es":"Negociación","en":"Negotiation"}', 4, 'open', 80, 14, true, 'orange'),
   ('{"es":"Ganada","en":"Won"}', 5, 'won', 100, NULL, false, 'teal'),
   ('{"es":"Perdida","en":"Lost"}', 6, 'lost', 0, NULL, false, 'gray')
 ) AS s("name", "sort", "category", "probability", "stall", "commit", "color");
