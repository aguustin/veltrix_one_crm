-- E6: catálogo y propuestas (docs/implementacion.md §E6).
-- Exclusión GiST con igualdad de UUID (D33). btree_gist es una extensión de confianza.
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- CreateEnum
CREATE TYPE "product_kind" AS ENUM ('product', 'service', 'bundle');
CREATE TYPE "recurrence" AS ENUM ('one_time', 'monthly', 'quarterly', 'semiannual', 'yearly');
CREATE TYPE "bundle_pricing" AS ENUM ('sum_of_items', 'fixed');
CREATE TYPE "discount_scope" AS ENUM ('all', 'product', 'category', 'price_list', 'segment', 'party');
CREATE TYPE "discount_type" AS ENUM ('percent', 'amount');
CREATE TYPE "proposal_status" AS ENUM ('draft', 'pending_approval', 'approved', 'sent', 'accepted', 'declined', 'expired', 'withdrawn', 'superseded');
CREATE TYPE "proposal_version_status" AS ENUM ('draft', 'pending_approval', 'approved', 'changes_requested', 'sent', 'superseded');
CREATE TYPE "proposal_line_type" AS ENUM ('product', 'bundle', 'bundle_component', 'custom');
CREATE TYPE "approver_type" AS ENUM ('member', 'role', 'team_supervisor', 'owner_supervisor');
CREATE TYPE "approval_status" AS ENUM ('pending', 'approved', 'rejected', 'cancelled');
CREATE TYPE "decision_kind" AS ENUM ('accepted', 'declined');

-- AlterTable
ALTER TABLE "org_settings"
  ADD COLUMN "proposal_number_prefix" VARCHAR(12) NOT NULL DEFAULT 'PRO',
  ADD COLUMN "proposal_validity_days" SMALLINT NOT NULL DEFAULT 30,
  ADD COLUMN "proposal_accept_marks_won" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "org_settings" ADD CONSTRAINT "org_settings_proposal_prefix" CHECK ("proposal_number_prefix" ~ '^[A-Za-z0-9]{1,12}$');
ALTER TABLE "org_settings" ADD CONSTRAINT "org_settings_proposal_validity" CHECK ("proposal_validity_days" BETWEEN 1 AND 365);

ALTER TABLE "notification" ADD COLUMN "proposal_id" UUID;

-- CreateTable
CREATE TABLE "org_sequence" (
    "organization_id" UUID NOT NULL,
    "key" VARCHAR(40) NOT NULL,
    "period" INTEGER NOT NULL,
    "next_value" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "org_sequence_pkey" PRIMARY KEY ("organization_id","key","period")
);

CREATE TABLE "product_category" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" JSONB NOT NULL,
    "parent_id" UUID,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "product_category_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "product" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "kind" "product_kind" NOT NULL,
    "code" CITEXT,
    "name" VARCHAR(300) NOT NULL,
    "name_key" VARCHAR(300) NOT NULL,
    "name_i18n" JSONB,
    "description" JSONB,
    "category_id" UUID,
    "unit_id" UUID,
    "recurrence" "recurrence" NOT NULL DEFAULT 'one_time',
    "default_term_months" SMALLINT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "bundle_pricing" "bundle_pricing",
    "custom_fields" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "product_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "bundle_item" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "bundle_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "sort" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "bundle_item_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "price_list" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "valid_from" DATE,
    "valid_to" DATE,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "price_list_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "price_list_assignment" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "price_list_id" UUID NOT NULL,
    "party_id" UUID,
    "segment_id" UUID,

    CONSTRAINT "price_list_assignment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "product_price" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "price_list_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "unit_price" DECIMAL(18,4) NOT NULL,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "product_price_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "discount_rule" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "scope_type" "discount_scope" NOT NULL,
    "scope_id" UUID,
    "discount_type" "discount_type" NOT NULL,
    "value" DECIMAL(18,4) NOT NULL,
    "max_without_approval_pct" DECIMAL(5,2),
    "valid_from" DATE,
    "valid_to" DATE,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "is_stackable" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "discount_rule_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "proposal" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number" VARCHAR(40) NOT NULL,
    "title" VARCHAR(300) NOT NULL,
    "opportunity_id" UUID NOT NULL,
    "party_id" UUID NOT NULL,
    "contact_person_id" UUID,
    "status" "proposal_status" NOT NULL DEFAULT 'draft',
    "current_version_id" UUID,
    "accepted_version_id" UUID,
    "currency" CHAR(3) NOT NULL,
    "total" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "total_base" DECIMAL(18,2),
    "valid_until" DATE NOT NULL,
    "sent_at" TIMESTAMPTZ(6),
    "first_sent_at" TIMESTAMPTZ(6),
    "decided_at" TIMESTAMPTZ(6),
    "decline_reason_id" UUID,
    "owner_id" UUID NOT NULL,
    "team_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),
    "deleted_by" UUID,

    CONSTRAINT "proposal_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "proposal_version" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "proposal_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "status" "proposal_version_status" NOT NULL DEFAULT 'draft',
    "currency" CHAR(3) NOT NULL,
    "price_list_id" UUID,
    "fx_rate_to_base" DECIMAL(20,10),
    "valid_until" DATE NOT NULL,
    "template_id" UUID,
    "locale" VARCHAR(20) NOT NULL,
    "pricing_date" DATE NOT NULL,
    "intro" VARCHAR(10000),
    "terms" VARCHAR(20000),
    "notes_to_customer" VARCHAR(10000),
    "global_discount_type" "discount_type",
    "global_discount_value" DECIMAL(18,4),
    "subtotal" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "discount_total" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "total_base" DECIMAL(18,2),
    "pdf_file_id" UUID,
    "pdf_requested_at" TIMESTAMPTZ(6),
    "sent_at" TIMESTAMPTZ(6),
    "sent_by" UUID,
    "locked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "proposal_version_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "proposal_section" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "title" VARCHAR(300) NOT NULL,
    "sort" INTEGER NOT NULL,

    CONSTRAINT "proposal_section_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "proposal_line" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "section_id" UUID,
    "sort" INTEGER NOT NULL,
    "line_type" "proposal_line_type" NOT NULL,
    "product_id" UUID,
    "parent_line_id" UUID,
    "name" VARCHAR(300) NOT NULL,
    "description" VARCHAR(10000),
    "quantity" DECIMAL(18,4) NOT NULL,
    "unit_label" VARCHAR(60),
    "list_unit_price" DECIMAL(18,4),
    "unit_price" DECIMAL(18,4) NOT NULL,
    "discount_type" "discount_type",
    "discount_value" DECIMAL(18,4),
    "discount_rule_id" UUID,
    "line_subtotal" DECIMAL(18,2) NOT NULL,
    "line_total" DECIMAL(18,2) NOT NULL,
    "recurrence" "recurrence",

    CONSTRAINT "proposal_line_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "approval_rule" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "conditions" JSONB NOT NULL,
    "approver_type" "approver_type" NOT NULL,
    "approver_ref" UUID,
    "sort" INTEGER NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "approval_rule_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "proposal_approval" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "approval_rule_id" UUID,
    "rule_name" VARCHAR(200) NOT NULL,
    "approver_member_id" UUID NOT NULL,
    "step" INTEGER NOT NULL,
    "status" "approval_status" NOT NULL DEFAULT 'pending',
    "request_comment" VARCHAR(2000),
    "comment" VARCHAR(2000),
    "requested_by" UUID NOT NULL,
    "requested_at" TIMESTAMPTZ(6) NOT NULL,
    "decided_at" TIMESTAMPTZ(6),

    CONSTRAINT "proposal_approval_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "proposal_decision" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "proposal_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "decision" "decision_kind" NOT NULL,
    "decided_by_person_id" UUID,
    "decided_by_name" VARCHAR(300),
    "decided_at" DATE NOT NULL,
    "evidence_file_id" UUID,
    "reason_id" UUID,
    "comment" VARCHAR(2000),
    "recorded_by" UUID NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "proposal_decision_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "proposal_template" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "layout" JSONB NOT NULL,
    "branding" JSONB NOT NULL DEFAULT '{}',
    "page_size" VARCHAR(10) NOT NULL DEFAULT 'A4',
    "default_terms_template_id" UUID,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "archived_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "proposal_template_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "terms_template" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "body" JSONB NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "archived_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "terms_template_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "product_category_organization_id_id_key" ON "product_category"("organization_id", "id");
CREATE INDEX "product_category_organization_id_parent_id_sort_idx" ON "product_category"("organization_id", "parent_id", "sort");
CREATE UNIQUE INDEX "product_organization_id_id_key" ON "product"("organization_id", "id");
CREATE UNIQUE INDEX "product_organization_id_code_key" ON "product"("organization_id", "code");
CREATE INDEX "product_organization_id_kind_name_key_id_idx" ON "product"("organization_id", "kind", "name_key", "id");
CREATE INDEX "product_organization_id_category_id_idx" ON "product"("organization_id", "category_id");
CREATE UNIQUE INDEX "bundle_item_bundle_id_product_id_key" ON "bundle_item"("bundle_id", "product_id");
CREATE INDEX "bundle_item_organization_id_product_id_idx" ON "bundle_item"("organization_id", "product_id");
CREATE UNIQUE INDEX "price_list_organization_id_id_key" ON "price_list"("organization_id", "id");
CREATE INDEX "price_list_organization_id_currency_idx" ON "price_list"("organization_id", "currency");
CREATE UNIQUE INDEX "price_list_assignment_price_list_id_party_id_key" ON "price_list_assignment"("price_list_id", "party_id");
CREATE UNIQUE INDEX "price_list_assignment_price_list_id_segment_id_key" ON "price_list_assignment"("price_list_id", "segment_id");
CREATE INDEX "price_list_assignment_organization_id_party_id_idx" ON "price_list_assignment"("organization_id", "party_id");
CREATE INDEX "price_list_assignment_organization_id_segment_id_idx" ON "price_list_assignment"("organization_id", "segment_id");
CREATE INDEX "product_price_organization_id_price_list_id_product_id_idx" ON "product_price"("organization_id", "price_list_id", "product_id");
CREATE INDEX "product_price_organization_id_product_id_idx" ON "product_price"("organization_id", "product_id");
CREATE UNIQUE INDEX "discount_rule_organization_id_id_key" ON "discount_rule"("organization_id", "id");
CREATE INDEX "discount_rule_organization_id_is_active_priority_idx" ON "discount_rule"("organization_id", "is_active", "priority");
CREATE UNIQUE INDEX "proposal_organization_id_id_key" ON "proposal"("organization_id", "id");
CREATE UNIQUE INDEX "proposal_organization_id_number_key" ON "proposal"("organization_id", "number");
CREATE INDEX "proposal_organization_id_opportunity_id_idx" ON "proposal"("organization_id", "opportunity_id");
CREATE INDEX "proposal_organization_id_party_id_idx" ON "proposal"("organization_id", "party_id");
CREATE INDEX "proposal_organization_id_status_valid_until_idx" ON "proposal"("organization_id", "status", "valid_until");
CREATE INDEX "proposal_organization_id_owner_id_status_idx" ON "proposal"("organization_id", "owner_id", "status");
CREATE INDEX "proposal_organization_id_updated_at_id_idx" ON "proposal"("organization_id", "updated_at" DESC, "id");
CREATE INDEX "proposal_organization_id_deleted_at_idx" ON "proposal"("organization_id", "deleted_at");
CREATE UNIQUE INDEX "proposal_version_organization_id_id_key" ON "proposal_version"("organization_id", "id");
CREATE UNIQUE INDEX "proposal_version_proposal_id_version_number_key" ON "proposal_version"("proposal_id", "version_number");
CREATE UNIQUE INDEX "proposal_section_organization_id_id_key" ON "proposal_section"("organization_id", "id");
CREATE INDEX "proposal_section_organization_id_version_id_sort_idx" ON "proposal_section"("organization_id", "version_id", "sort");
CREATE UNIQUE INDEX "proposal_line_organization_id_id_key" ON "proposal_line"("organization_id", "id");
CREATE INDEX "proposal_line_organization_id_version_id_sort_idx" ON "proposal_line"("organization_id", "version_id", "sort");
CREATE INDEX "proposal_line_organization_id_product_id_idx" ON "proposal_line"("organization_id", "product_id");
CREATE UNIQUE INDEX "approval_rule_organization_id_id_key" ON "approval_rule"("organization_id", "id");
CREATE INDEX "approval_rule_organization_id_sort_idx" ON "approval_rule"("organization_id", "sort");
CREATE UNIQUE INDEX "proposal_approval_organization_id_id_key" ON "proposal_approval"("organization_id", "id");
CREATE INDEX "proposal_approval_organization_id_version_id_step_idx" ON "proposal_approval"("organization_id", "version_id", "step");
CREATE INDEX "proposal_approval_organization_id_approver_member_id_status_idx" ON "proposal_approval"("organization_id", "approver_member_id", "status");
CREATE INDEX "proposal_decision_organization_id_proposal_id_idx" ON "proposal_decision"("organization_id", "proposal_id");
CREATE UNIQUE INDEX "proposal_template_organization_id_id_key" ON "proposal_template"("organization_id", "id");
CREATE UNIQUE INDEX "terms_template_organization_id_id_key" ON "terms_template"("organization_id", "id");
CREATE INDEX "notification_organization_id_proposal_id_idx" ON "notification"("organization_id", "proposal_id");

-- AddForeignKey
ALTER TABLE "notification" ADD CONSTRAINT "notification_organization_id_proposal_id_fkey" FOREIGN KEY ("organization_id", "proposal_id") REFERENCES "proposal"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "product_category" ADD CONSTRAINT "product_category_organization_id_parent_id_fkey" FOREIGN KEY ("organization_id", "parent_id") REFERENCES "product_category"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "product" ADD CONSTRAINT "product_organization_id_category_id_fkey" FOREIGN KEY ("organization_id", "category_id") REFERENCES "product_category"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "product" ADD CONSTRAINT "product_organization_id_unit_id_fkey" FOREIGN KEY ("organization_id", "unit_id") REFERENCES "list_value"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "bundle_item" ADD CONSTRAINT "bundle_item_organization_id_bundle_id_fkey" FOREIGN KEY ("organization_id", "bundle_id") REFERENCES "product"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "bundle_item" ADD CONSTRAINT "bundle_item_organization_id_product_id_fkey" FOREIGN KEY ("organization_id", "product_id") REFERENCES "product"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "price_list_assignment" ADD CONSTRAINT "price_list_assignment_organization_id_price_list_id_fkey" FOREIGN KEY ("organization_id", "price_list_id") REFERENCES "price_list"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "price_list_assignment" ADD CONSTRAINT "price_list_assignment_organization_id_party_id_fkey" FOREIGN KEY ("organization_id", "party_id") REFERENCES "party"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "price_list_assignment" ADD CONSTRAINT "price_list_assignment_organization_id_segment_id_fkey" FOREIGN KEY ("organization_id", "segment_id") REFERENCES "list_value"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "product_price" ADD CONSTRAINT "product_price_organization_id_price_list_id_fkey" FOREIGN KEY ("organization_id", "price_list_id") REFERENCES "price_list"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "product_price" ADD CONSTRAINT "product_price_organization_id_product_id_fkey" FOREIGN KEY ("organization_id", "product_id") REFERENCES "product"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "proposal" ADD CONSTRAINT "proposal_organization_id_opportunity_id_fkey" FOREIGN KEY ("organization_id", "opportunity_id") REFERENCES "opportunity"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "proposal" ADD CONSTRAINT "proposal_organization_id_party_id_fkey" FOREIGN KEY ("organization_id", "party_id") REFERENCES "party"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "proposal" ADD CONSTRAINT "proposal_organization_id_contact_person_id_fkey" FOREIGN KEY ("organization_id", "contact_person_id") REFERENCES "party"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "proposal" ADD CONSTRAINT "proposal_organization_id_owner_id_fkey" FOREIGN KEY ("organization_id", "owner_id") REFERENCES "member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "proposal" ADD CONSTRAINT "proposal_organization_id_team_id_fkey" FOREIGN KEY ("organization_id", "team_id") REFERENCES "team"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "proposal" ADD CONSTRAINT "proposal_organization_id_decline_reason_id_fkey" FOREIGN KEY ("organization_id", "decline_reason_id") REFERENCES "list_value"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "proposal_version" ADD CONSTRAINT "proposal_version_organization_id_proposal_id_fkey" FOREIGN KEY ("organization_id", "proposal_id") REFERENCES "proposal"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "proposal_version" ADD CONSTRAINT "proposal_version_organization_id_price_list_id_fkey" FOREIGN KEY ("organization_id", "price_list_id") REFERENCES "price_list"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "proposal_version" ADD CONSTRAINT "proposal_version_organization_id_template_id_fkey" FOREIGN KEY ("organization_id", "template_id") REFERENCES "proposal_template"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "proposal_version" ADD CONSTRAINT "proposal_version_organization_id_pdf_file_id_fkey" FOREIGN KEY ("organization_id", "pdf_file_id") REFERENCES "file"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "proposal_section" ADD CONSTRAINT "proposal_section_organization_id_version_id_fkey" FOREIGN KEY ("organization_id", "version_id") REFERENCES "proposal_version"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "proposal_line" ADD CONSTRAINT "proposal_line_organization_id_version_id_fkey" FOREIGN KEY ("organization_id", "version_id") REFERENCES "proposal_version"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "proposal_line" ADD CONSTRAINT "proposal_line_organization_id_section_id_fkey" FOREIGN KEY ("organization_id", "section_id") REFERENCES "proposal_section"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "proposal_line" ADD CONSTRAINT "proposal_line_organization_id_product_id_fkey" FOREIGN KEY ("organization_id", "product_id") REFERENCES "product"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "proposal_line" ADD CONSTRAINT "proposal_line_organization_id_parent_line_id_fkey" FOREIGN KEY ("organization_id", "parent_line_id") REFERENCES "proposal_line"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "proposal_line" ADD CONSTRAINT "proposal_line_organization_id_discount_rule_id_fkey" FOREIGN KEY ("organization_id", "discount_rule_id") REFERENCES "discount_rule"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "proposal_approval" ADD CONSTRAINT "proposal_approval_organization_id_version_id_fkey" FOREIGN KEY ("organization_id", "version_id") REFERENCES "proposal_version"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "proposal_approval" ADD CONSTRAINT "proposal_approval_organization_id_approval_rule_id_fkey" FOREIGN KEY ("organization_id", "approval_rule_id") REFERENCES "approval_rule"("organization_id", "id") ON DELETE SET NULL ("approval_rule_id") ON UPDATE RESTRICT;
ALTER TABLE "proposal_approval" ADD CONSTRAINT "proposal_approval_organization_id_approver_member_id_fkey" FOREIGN KEY ("organization_id", "approver_member_id") REFERENCES "member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "proposal_decision" ADD CONSTRAINT "proposal_decision_organization_id_proposal_id_fkey" FOREIGN KEY ("organization_id", "proposal_id") REFERENCES "proposal"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "proposal_decision" ADD CONSTRAINT "proposal_decision_organization_id_version_id_fkey" FOREIGN KEY ("organization_id", "version_id") REFERENCES "proposal_version"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "proposal_decision" ADD CONSTRAINT "proposal_decision_organization_id_decided_by_person_id_fkey" FOREIGN KEY ("organization_id", "decided_by_person_id") REFERENCES "party"("organization_id", "id") ON DELETE SET NULL ("decided_by_person_id") ON UPDATE RESTRICT;
ALTER TABLE "proposal_decision" ADD CONSTRAINT "proposal_decision_organization_id_evidence_file_id_fkey" FOREIGN KEY ("organization_id", "evidence_file_id") REFERENCES "file"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "proposal_decision" ADD CONSTRAINT "proposal_decision_organization_id_reason_id_fkey" FOREIGN KEY ("organization_id", "reason_id") REFERENCES "list_value"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "proposal_template" ADD CONSTRAINT "proposal_template_organization_id_default_terms_template_i_fkey" FOREIGN KEY ("organization_id", "default_terms_template_id") REFERENCES "terms_template"("organization_id", "id") ON DELETE SET NULL ("default_terms_template_id") ON UPDATE RESTRICT;
-- Versión actual y aceptada: diferidas porque la propuesta se crea antes que su versión.
ALTER TABLE "proposal" ADD CONSTRAINT "proposal_current_version_fkey" FOREIGN KEY ("organization_id", "current_version_id") REFERENCES "proposal_version"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE "proposal" ADD CONSTRAINT "proposal_accepted_version_fkey" FOREIGN KEY ("organization_id", "accepted_version_id") REFERENCES "proposal_version"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT DEFERRABLE INITIALLY DEFERRED;

-- ── Invariantes del catálogo ───────────────────────────────────
ALTER TABLE "product" ADD CONSTRAINT "product_bundle_pricing" CHECK (("kind" = 'bundle') = ("bundle_pricing" IS NOT NULL));
ALTER TABLE "product" ADD CONSTRAINT "product_term_positive" CHECK ("default_term_months" IS NULL OR "default_term_months" > 0);
ALTER TABLE "bundle_item" ADD CONSTRAINT "bundle_item_quantity" CHECK ("quantity" > 0);
ALTER TABLE "bundle_item" ADD CONSTRAINT "bundle_item_not_self" CHECK ("bundle_id" <> "product_id");
ALTER TABLE "price_list" ADD CONSTRAINT "price_list_validity" CHECK ("valid_to" IS NULL OR "valid_from" IS NULL OR "valid_to" >= "valid_from");
ALTER TABLE "price_list" ADD CONSTRAINT "price_list_default_active" CHECK (NOT "is_default" OR "is_active");
CREATE UNIQUE INDEX "price_list_one_default" ON "price_list"("organization_id", "currency") WHERE "is_default";
ALTER TABLE "price_list_assignment" ADD CONSTRAINT "price_list_assignment_one_target" CHECK (num_nonnulls("party_id", "segment_id") = 1);
ALTER TABLE "product_price" ADD CONSTRAINT "product_price_non_negative" CHECK ("unit_price" >= 0);
ALTER TABLE "product_price" ADD CONSTRAINT "product_price_validity" CHECK ("valid_to" IS NULL OR "valid_to" >= "valid_from");
-- D33: un precio habitual (sin fin) por producto y lista…
CREATE UNIQUE INDEX "product_price_one_regular" ON "product_price"("price_list_id", "product_id") WHERE "valid_to" IS NULL;
-- …y temporales que no se superponen entre sí.
ALTER TABLE "product_price" ADD CONSTRAINT "product_price_no_overlap" EXCLUDE USING gist (
  "price_list_id" WITH =, "product_id" WITH =, daterange("valid_from", "valid_to", '[]') WITH &&
) WHERE ("valid_to" IS NOT NULL);
ALTER TABLE "discount_rule" ADD CONSTRAINT "discount_rule_scope" CHECK (("scope_type" = 'all') = ("scope_id" IS NULL));
ALTER TABLE "discount_rule" ADD CONSTRAINT "discount_rule_value" CHECK ("value" >= 0 AND ("discount_type" <> 'percent' OR "value" <= 100));
ALTER TABLE "discount_rule" ADD CONSTRAINT "discount_rule_max_pct" CHECK ("max_without_approval_pct" IS NULL OR "max_without_approval_pct" BETWEEN 0 AND 100);
ALTER TABLE "discount_rule" ADD CONSTRAINT "discount_rule_validity" CHECK ("valid_to" IS NULL OR "valid_from" IS NULL OR "valid_to" >= "valid_from");

-- ── Invariantes de propuestas ──────────────────────────────────
-- Una sola propuesta aceptada por oportunidad.
CREATE UNIQUE INDEX "proposal_one_accepted" ON "proposal"("opportunity_id") WHERE "status" = 'accepted';
ALTER TABLE "proposal" ADD CONSTRAINT "proposal_accepted_version" CHECK (("status" = 'accepted') = ("accepted_version_id" IS NOT NULL));
-- Enviada ⇔ bloqueada. Una sustituida pudo no haberse enviado nunca.
ALTER TABLE "proposal_version" ADD CONSTRAINT "proposal_version_sent_locked" CHECK (
  ("locked_at" IS NULL OR ("sent_at" IS NOT NULL AND "status" IN ('sent', 'superseded')))
  AND ("status" <> 'sent' OR "locked_at" IS NOT NULL));
ALTER TABLE "proposal_version" ADD CONSTRAINT "proposal_version_global_discount" CHECK (
  ("global_discount_type" IS NULL) = ("global_discount_value" IS NULL)
  AND ("global_discount_value" IS NULL OR "global_discount_value" >= 0)
  AND ("global_discount_type" IS DISTINCT FROM 'percent' OR "global_discount_value" <= 100));
ALTER TABLE "proposal_line" ADD CONSTRAINT "proposal_line_custom_no_product" CHECK (("line_type" = 'custom') = ("product_id" IS NULL));
ALTER TABLE "proposal_line" ADD CONSTRAINT "proposal_line_component_parent" CHECK (("line_type" = 'bundle_component') = ("parent_line_id" IS NOT NULL));
ALTER TABLE "proposal_line" ADD CONSTRAINT "proposal_line_amounts" CHECK ("quantity" > 0 AND "unit_price" >= 0);
ALTER TABLE "proposal_line" ADD CONSTRAINT "proposal_line_discount" CHECK (
  ("discount_type" IS NULL) = ("discount_value" IS NULL)
  AND ("discount_value" IS NULL OR "discount_value" >= 0)
  AND ("discount_type" IS DISTINCT FROM 'percent' OR "discount_value" <= 100));
ALTER TABLE "approval_rule" ADD CONSTRAINT "approval_rule_ref" CHECK (("approver_type" IN ('member', 'role')) = ("approver_ref" IS NOT NULL));
ALTER TABLE "proposal_decision" ADD CONSTRAINT "proposal_decision_reason" CHECK ("decision" = 'declined' OR "reason_id" IS NULL);
CREATE UNIQUE INDEX "proposal_template_one_default" ON "proposal_template"("organization_id") WHERE "is_default";
CREATE UNIQUE INDEX "terms_template_one_default" ON "terms_template"("organization_id") WHERE "is_default";

-- ── Inmutabilidad de versiones enviadas ────────────────────────
-- Una versión con `locked_at` sólo puede pasar de enviada a sustituida y recibir su PDF una vez.
-- Sus secciones y líneas no se insertan, modifican ni borran. Sólo desaparecen cuando se purga
-- la propuesta completa (en la cascada la propuesta ya no existe).
CREATE FUNCTION proposal_version_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."locked_at" IS NOT NULL AND EXISTS (SELECT 1 FROM "proposal" WHERE "id" = OLD."proposal_id") THEN
      RAISE EXCEPTION 'proposal version % is locked', OLD."id" USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD."locked_at" IS NOT NULL AND (
       (to_jsonb(NEW) - ARRAY['status', 'pdf_file_id', 'pdf_requested_at', 'updated_at'])
         IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'pdf_file_id', 'pdf_requested_at', 'updated_at'])
       OR NEW."status" NOT IN ('sent', 'superseded')
       OR (OLD."pdf_file_id" IS NOT NULL AND NEW."pdf_file_id" IS DISTINCT FROM OLD."pdf_file_id")) THEN
    RAISE EXCEPTION 'proposal version % is locked', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "proposal_version_guard" BEFORE UPDATE OR DELETE ON "proposal_version"
  FOR EACH ROW EXECUTE FUNCTION proposal_version_guard();

CREATE FUNCTION proposal_content_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (TG_OP <> 'INSERT' AND EXISTS (SELECT 1 FROM "proposal_version" WHERE "id" = OLD."version_id" AND "locked_at" IS NOT NULL))
     OR (TG_OP <> 'DELETE' AND EXISTS (SELECT 1 FROM "proposal_version" WHERE "id" = NEW."version_id" AND "locked_at" IS NOT NULL)) THEN
    RAISE EXCEPTION 'proposal version is locked' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "proposal_section_guard" BEFORE INSERT OR UPDATE OR DELETE ON "proposal_section"
  FOR EACH ROW EXECUTE FUNCTION proposal_content_guard();
CREATE TRIGGER "proposal_line_guard" BEFORE INSERT OR UPDATE OR DELETE ON "proposal_line"
  FOR EACH ROW EXECUTE FUNCTION proposal_content_guard();

-- ── Aislamiento por organización ───────────────────────────────
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['org_sequence', 'product_category', 'product', 'bundle_item', 'price_list',
    'price_list_assignment', 'product_price', 'discount_rule', 'proposal', 'proposal_version',
    'proposal_section', 'proposal_line', 'approval_rule', 'proposal_approval', 'proposal_decision',
    'proposal_template', 'terms_template'] LOOP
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
-- Las decisiones registradas no se modifican.
REVOKE UPDATE ON "proposal_decision" FROM crm_app;
-- Solo la fusión de clientes la toca: mueve a quien firmó al registro que sigue.
GRANT UPDATE ("decided_by_person_id") ON "proposal_decision" TO crm_app;

-- ── Plantillas iniciales ───────────────────────────────────────
-- Las organizaciones nuevas las reciben al aprovisionarse. D42: precios sin impuestos.
INSERT INTO "terms_template" ("id", "organization_id", "name", "body", "is_default", "updated_at")
SELECT gen_random_uuid(), o."id", 'Condiciones generales',
       '{"es":"Precios sin impuestos.\nValidez según la fecha indicada en la propuesta.","en":"Prices exclude taxes.\nValid until the date stated in this proposal."}'::jsonb,
       true, now()
  FROM "organization_ref" o
 WHERE o."provisioned_at" IS NOT NULL;

INSERT INTO "proposal_template" ("id", "organization_id", "name", "layout", "branding", "default_terms_template_id", "is_default", "updated_at")
SELECT gen_random_uuid(), t."organization_id", 'Estándar',
       '{"blocks":[{"type":"header"},{"type":"intro"},{"type":"lines"},{"type":"totals"},{"type":"terms"},{"type":"notes"},{"type":"signature"}]}'::jsonb,
       '{"primaryColor":"#3D3DF5","accentColor":"#111827"}'::jsonb,
       t."id", true, now()
  FROM "terms_template" t;
