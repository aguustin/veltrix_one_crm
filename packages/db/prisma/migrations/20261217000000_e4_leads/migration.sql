-- E4 — Leads: ciclo de vida, conversión y vínculos con leads (docs/modelo-datos.md §3.5).
-- Las tablas de vínculo pasan a admitir un cliente o un lead, nunca los dos (§1.3).

-- CreateEnum
CREATE TYPE "lead_status_category" AS ENUM ('open', 'qualified', 'converted', 'disqualified');

-- AlterTable
ALTER TABLE "activity_link" ADD COLUMN     "lead_id" UUID,
ALTER COLUMN "party_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "contact_point" ADD COLUMN     "lead_id" UUID,
ALTER COLUMN "party_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "file_link" ADD COLUMN     "lead_id" UUID,
ALTER COLUMN "party_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "note_link" ADD COLUMN     "lead_id" UUID,
ALTER COLUMN "party_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "notification" ADD COLUMN     "lead_id" UUID;

-- AlterTable
ALTER TABLE "party" ADD COLUMN     "source_lead_id" UUID;

-- AlterTable
ALTER TABLE "tag_assignment" ADD COLUMN     "lead_id" UUID,
ALTER COLUMN "party_id" DROP NOT NULL;

-- AlterTable
-- El registro deja de ser parte de la clave: puede ser un cliente o un lead.
ALTER TABLE "timeline_entry_link" DROP CONSTRAINT "timeline_entry_link_pkey",
ADD COLUMN     "id" UUID,
ADD COLUMN     "lead_id" UUID,
ALTER COLUMN "party_id" DROP NOT NULL;
UPDATE "timeline_entry_link" SET "id" = gen_random_uuid();
ALTER TABLE "timeline_entry_link" ALTER COLUMN "id" SET NOT NULL,
ADD CONSTRAINT "timeline_entry_link_pkey" PRIMARY KEY ("id", "occurred_at");

-- CreateTable
CREATE TABLE "lead_status" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" JSONB NOT NULL,
    "category" "lead_status_category" NOT NULL,
    "sort" INTEGER NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "color" VARCHAR(20),
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "archived_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "lead_status_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lead" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "first_name" VARCHAR(150),
    "last_name" VARCHAR(150),
    "company_name" VARCHAR(300),
    "display_name" VARCHAR(300) NOT NULL,
    "name_key" VARCHAR(300) NOT NULL,
    "company_key" VARCHAR(300),
    "job_title" VARCHAR(200),
    "city" VARCHAR(200),
    "country_code" CHAR(2),
    "website" VARCHAR(500),
    "status_id" UUID NOT NULL,
    "status_changed_at" TIMESTAMPTZ(6) NOT NULL,
    "source_id" UUID,
    "source_detail" VARCHAR(300),
    "first_contacted_at" TIMESTAMPTZ(6),
    "qualified_at" TIMESTAMPTZ(6),
    "disqualify_reason_id" UUID,
    "disqualify_comment" VARCHAR(2000),
    "disqualified_at" TIMESTAMPTZ(6),
    "converted_at" TIMESTAMPTZ(6),
    "converted_by" UUID,
    "converted_person_id" UUID,
    "converted_company_id" UUID,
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

    CONSTRAINT "lead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lead_status_history" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "from_status_id" UUID,
    "to_status_id" UUID NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    "changed_by" UUID,

    CONSTRAINT "lead_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "lead_status_organization_id_sort_idx" ON "lead_status"("organization_id", "sort");

-- CreateIndex
CREATE UNIQUE INDEX "lead_status_organization_id_id_key" ON "lead_status"("organization_id", "id");

-- CreateIndex
CREATE INDEX "lead_organization_id_status_id_name_key_id_idx" ON "lead"("organization_id", "status_id", "name_key", "id");

-- CreateIndex
CREATE INDEX "lead_organization_id_owner_id_status_id_idx" ON "lead"("organization_id", "owner_id", "status_id");

-- CreateIndex
CREATE INDEX "lead_organization_id_name_key_id_idx" ON "lead"("organization_id", "name_key", "id");

-- CreateIndex
CREATE INDEX "lead_organization_id_created_at_id_idx" ON "lead"("organization_id", "created_at" DESC, "id");

-- CreateIndex
CREATE INDEX "lead_organization_id_updated_at_id_idx" ON "lead"("organization_id", "updated_at" DESC, "id");

-- CreateIndex
CREATE INDEX "lead_organization_id_company_key_idx" ON "lead"("organization_id", "company_key");

-- CreateIndex
CREATE INDEX "lead_organization_id_deleted_at_idx" ON "lead"("organization_id", "deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "lead_organization_id_id_key" ON "lead"("organization_id", "id");

-- CreateIndex
CREATE INDEX "lead_status_history_organization_id_lead_id_changed_at_idx" ON "lead_status_history"("organization_id", "lead_id", "changed_at");

-- CreateIndex
CREATE INDEX "activity_link_organization_id_lead_id_idx" ON "activity_link"("organization_id", "lead_id");

-- CreateIndex
CREATE UNIQUE INDEX "activity_link_activity_id_lead_id_key" ON "activity_link"("activity_id", "lead_id");

-- CreateIndex
CREATE INDEX "contact_point_organization_id_lead_id_idx" ON "contact_point"("organization_id", "lead_id");

-- CreateIndex
CREATE INDEX "file_link_organization_id_lead_id_idx" ON "file_link"("organization_id", "lead_id");

-- CreateIndex
CREATE UNIQUE INDEX "file_link_file_id_lead_id_key" ON "file_link"("file_id", "lead_id");

-- CreateIndex
CREATE INDEX "note_link_organization_id_lead_id_idx" ON "note_link"("organization_id", "lead_id");

-- CreateIndex
CREATE UNIQUE INDEX "note_link_note_id_lead_id_key" ON "note_link"("note_id", "lead_id");

-- CreateIndex
CREATE INDEX "tag_assignment_organization_id_lead_id_idx" ON "tag_assignment"("organization_id", "lead_id");

-- CreateIndex
CREATE UNIQUE INDEX "tag_assignment_tag_id_lead_id_key" ON "tag_assignment"("tag_id", "lead_id");

-- CreateIndex
CREATE INDEX "timeline_entry_link_organization_id_lead_id_occurred_at_idx" ON "timeline_entry_link"("organization_id", "lead_id", "occurred_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "timeline_entry_link_entry_id_occurred_at_party_id_key" ON "timeline_entry_link"("entry_id", "occurred_at", "party_id");

-- CreateIndex
CREATE UNIQUE INDEX "timeline_entry_link_entry_id_occurred_at_lead_id_key" ON "timeline_entry_link"("entry_id", "occurred_at", "lead_id");

-- AddForeignKey
ALTER TABLE "party" ADD CONSTRAINT "party_organization_id_source_lead_id_fkey" FOREIGN KEY ("organization_id", "source_lead_id") REFERENCES "lead"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contact_point" ADD CONSTRAINT "contact_point_organization_id_lead_id_fkey" FOREIGN KEY ("organization_id", "lead_id") REFERENCES "lead"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tag_assignment" ADD CONSTRAINT "tag_assignment_organization_id_lead_id_fkey" FOREIGN KEY ("organization_id", "lead_id") REFERENCES "lead"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "note_link" ADD CONSTRAINT "note_link_organization_id_lead_id_fkey" FOREIGN KEY ("organization_id", "lead_id") REFERENCES "lead"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "file_link" ADD CONSTRAINT "file_link_organization_id_lead_id_fkey" FOREIGN KEY ("organization_id", "lead_id") REFERENCES "lead"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "timeline_entry_link" ADD CONSTRAINT "timeline_entry_link_organization_id_lead_id_fkey" FOREIGN KEY ("organization_id", "lead_id") REFERENCES "lead"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "activity_link" ADD CONSTRAINT "activity_link_organization_id_lead_id_fkey" FOREIGN KEY ("organization_id", "lead_id") REFERENCES "lead"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "notification" ADD CONSTRAINT "notification_organization_id_lead_id_fkey" FOREIGN KEY ("organization_id", "lead_id") REFERENCES "lead"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "lead" ADD CONSTRAINT "lead_organization_id_owner_id_fkey" FOREIGN KEY ("organization_id", "owner_id") REFERENCES "member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "lead" ADD CONSTRAINT "lead_organization_id_team_id_fkey" FOREIGN KEY ("organization_id", "team_id") REFERENCES "team"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "lead" ADD CONSTRAINT "lead_organization_id_status_id_fkey" FOREIGN KEY ("organization_id", "status_id") REFERENCES "lead_status"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "lead" ADD CONSTRAINT "lead_organization_id_source_id_fkey" FOREIGN KEY ("organization_id", "source_id") REFERENCES "list_value"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "lead" ADD CONSTRAINT "lead_organization_id_disqualify_reason_id_fkey" FOREIGN KEY ("organization_id", "disqualify_reason_id") REFERENCES "list_value"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "lead" ADD CONSTRAINT "lead_organization_id_converted_person_id_fkey" FOREIGN KEY ("organization_id", "converted_person_id") REFERENCES "party"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "lead" ADD CONSTRAINT "lead_organization_id_converted_company_id_fkey" FOREIGN KEY ("organization_id", "converted_company_id") REFERENCES "party"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "lead_status_history" ADD CONSTRAINT "lead_status_history_organization_id_lead_id_fkey" FOREIGN KEY ("organization_id", "lead_id") REFERENCES "lead"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "lead_status_history" ADD CONSTRAINT "lead_status_history_organization_id_from_status_id_fkey" FOREIGN KEY ("organization_id", "from_status_id") REFERENCES "lead_status"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "lead_status_history" ADD CONSTRAINT "lead_status_history_organization_id_to_status_id_fkey" FOREIGN KEY ("organization_id", "to_status_id") REFERENCES "lead_status"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ── Exactamente un registro por vínculo ────────────────────────
ALTER TABLE "contact_point" ADD CONSTRAINT "contact_point_one_record" CHECK (num_nonnulls("party_id", "lead_id") = 1);
ALTER TABLE "note_link" ADD CONSTRAINT "note_link_one_record" CHECK (num_nonnulls("party_id", "lead_id") = 1);
ALTER TABLE "file_link" ADD CONSTRAINT "file_link_one_record" CHECK (num_nonnulls("party_id", "lead_id") = 1);
ALTER TABLE "tag_assignment" ADD CONSTRAINT "tag_assignment_one_record" CHECK (num_nonnulls("party_id", "lead_id") = 1);
ALTER TABLE "activity_link" ADD CONSTRAINT "activity_link_one_record" CHECK (num_nonnulls("party_id", "lead_id") = 1);
ALTER TABLE "timeline_entry_link" ADD CONSTRAINT "timeline_entry_link_one_record" CHECK (num_nonnulls("party_id", "lead_id") = 1);

-- Un solo estado inicial por organización.
CREATE UNIQUE INDEX "lead_status_one_default" ON "lead_status"("organization_id") WHERE "is_default";
ALTER TABLE "lead_status" ADD CONSTRAINT "lead_status_default_open" CHECK (NOT "is_default" OR "category" = 'open');
-- Coherencia entre el estado de conversión y sus resultados.
ALTER TABLE "lead" ADD CONSTRAINT "lead_converted_has_result"
  CHECK ("converted_at" IS NULL OR "converted_person_id" IS NOT NULL OR "converted_company_id" IS NOT NULL);

-- ── Aislamiento por organización ───────────────────────────────
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['lead', 'lead_status', 'lead_status_history'] LOOP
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

-- ── Estados iniciales (docs/producto.md M03) ───────────────────
-- Las organizaciones nuevas los reciben al aprovisionarse.
INSERT INTO "lead_status" ("id", "organization_id", "name", "category", "sort", "is_default", "color", "is_system", "updated_at")
SELECT gen_random_uuid(), o."id", s."name"::jsonb, s."category"::lead_status_category, s."sort", s."is_default", s."color", true, now()
  FROM "organization_ref" o
 CROSS JOIN (VALUES
   ('{"es":"Nuevo","en":"New"}', 'open', 1, true, 'blue'),
   ('{"es":"Pendiente de contacto","en":"To contact"}', 'open', 2, false, 'cyan'),
   ('{"es":"En contacto","en":"Contacted"}', 'open', 3, false, 'violet'),
   ('{"es":"Calificado","en":"Qualified"}', 'qualified', 4, false, 'teal'),
   ('{"es":"Convertido","en":"Converted"}', 'converted', 5, false, 'olive'),
   ('{"es":"Descartado","en":"Disqualified"}', 'disqualified', 6, false, 'gray')
 ) AS s("name", "category", "sort", "is_default", "color")
 WHERE o."provisioned_at" IS NOT NULL;
