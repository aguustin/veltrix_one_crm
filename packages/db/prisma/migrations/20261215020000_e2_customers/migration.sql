-- E2 · Clientes y contactos, colaboración, campos personalizados, duplicados y búsqueda.

-- CreateEnum
CREATE TYPE "view_visibility" AS ENUM ('private', 'team', 'org');

-- CreateEnum
CREATE TYPE "party_kind" AS ENUM ('company', 'person');

-- CreateEnum
CREATE TYPE "relationship_status" AS ENUM ('contact', 'prospect', 'customer', 'former_customer');

-- CreateEnum
CREATE TYPE "company_structure" AS ENUM ('group', 'company', 'branch', 'business_unit');

-- CreateEnum
CREATE TYPE "relationship_period" AS ENUM ('current', 'former');

-- CreateEnum
CREATE TYPE "contact_point_type" AS ENUM ('email', 'phone', 'mobile', 'whatsapp', 'other');

-- CreateEnum
CREATE TYPE "contact_point_label" AS ENUM ('work', 'personal', 'other');

-- CreateEnum
CREATE TYPE "address_type" AS ENUM ('office', 'billing', 'shipping', 'other');

-- CreateEnum
CREATE TYPE "share_access" AS ENUM ('read', 'edit');

-- CreateEnum
CREATE TYPE "duplicate_status" AS ENUM ('open', 'dismissed', 'merged');

-- CreateEnum
CREATE TYPE "note_visibility" AS ENUM ('private', 'shared');

-- CreateEnum
CREATE TYPE "file_scan_status" AS ENUM ('uploading', 'pending', 'clean', 'infected', 'failed');

-- CreateEnum
CREATE TYPE "file_visibility" AS ENUM ('normal', 'restricted');

-- CreateTable
CREATE TABLE "custom_field_definition" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "entity_type" VARCHAR(40) NOT NULL,
    "key" VARCHAR(60) NOT NULL,
    "label" JSONB NOT NULL,
    "help" JSONB,
    "field_type" VARCHAR(30) NOT NULL,
    "options" JSONB NOT NULL DEFAULT '[]',
    "default_value" JSONB,
    "is_required" BOOLEAN NOT NULL DEFAULT false,
    "is_sensitive" BOOLEAN NOT NULL DEFAULT false,
    "is_searchable" BOOLEAN NOT NULL DEFAULT false,
    "is_filterable" BOOLEAN NOT NULL DEFAULT false,
    "show_in_quick_create" BOOLEAN NOT NULL DEFAULT false,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "custom_field_definition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "saved_view" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "entity_type" VARCHAR(40) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "owner_id" UUID NOT NULL,
    "visibility" "view_visibility" NOT NULL DEFAULT 'private',
    "config" JSONB NOT NULL,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "saved_view_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tag" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" CITEXT NOT NULL,
    "color" VARCHAR(20) NOT NULL DEFAULT 'gray',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "tag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "party" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "kind" "party_kind" NOT NULL,
    "display_name" VARCHAR(300) NOT NULL,
    "name_key" VARCHAR(300) NOT NULL,
    "match_key" VARCHAR(300) NOT NULL,
    "relationship_status" "relationship_status" NOT NULL DEFAULT 'contact',
    "customer_since" DATE,
    "industry_id" UUID,
    "segment_id" UUID,
    "payment_terms_id" UUID,
    "preferred_currency" CHAR(3),
    "preferred_locale" VARCHAR(20),
    "commercial_conditions" VARCHAR(4000),
    "preferences" VARCHAR(4000),
    "owner_id" UUID NOT NULL,
    "team_id" UUID,
    "custom_fields" JSONB NOT NULL DEFAULT '{}',
    "last_interaction_at" TIMESTAMPTZ(6),
    "next_activity_at" TIMESTAMPTZ(6),
    "is_demo" BOOLEAN NOT NULL DEFAULT false,
    "merged_into_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),
    "deleted_by" UUID,

    CONSTRAINT "party_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "company" (
    "party_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "legal_name" VARCHAR(300),
    "tax_id" VARCHAR(60),
    "tax_id_type" VARCHAR(30),
    "tax_id_key" VARCHAR(60),
    "tax_id_unique" BOOLEAN NOT NULL DEFAULT false,
    "domain" CITEXT,
    "website" VARCHAR(500),
    "size_id" UUID,
    "structure_type" "company_structure" NOT NULL DEFAULT 'company',
    "parent_company_id" UUID,

    CONSTRAINT "company_pkey" PRIMARY KEY ("party_id")
);

-- CreateTable
CREATE TABLE "person" (
    "party_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "first_name" VARCHAR(150) NOT NULL,
    "last_name" VARCHAR(150),
    "job_title" VARCHAR(150),
    "social_profiles" JSONB NOT NULL DEFAULT '{}',
    "communication_consent" JSONB,

    CONSTRAINT "person_pkey" PRIMARY KEY ("party_id")
);

-- CreateTable
CREATE TABLE "party_relationship" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "job_title" VARCHAR(150),
    "department" VARCHAR(150),
    "is_primary_contact" BOOLEAN NOT NULL DEFAULT false,
    "is_primary_company" BOOLEAN NOT NULL DEFAULT false,
    "status" "relationship_period" NOT NULL DEFAULT 'current',
    "start_date" DATE,
    "end_date" DATE,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "party_relationship_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "party_relationship_role" (
    "organization_id" UUID NOT NULL,
    "relationship_id" UUID NOT NULL,
    "contact_role_id" UUID NOT NULL,

    CONSTRAINT "party_relationship_role_pkey" PRIMARY KEY ("relationship_id","contact_role_id")
);

-- CreateTable
CREATE TABLE "contact_point" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "party_id" UUID NOT NULL,
    "type" "contact_point_type" NOT NULL,
    "label" "contact_point_label" NOT NULL DEFAULT 'work',
    "value" VARCHAR(320) NOT NULL,
    "normalized_value" VARCHAR(320) NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "opted_out" BOOLEAN NOT NULL DEFAULT false,
    "sort" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "contact_point_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "address" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "party_id" UUID NOT NULL,
    "type" "address_type" NOT NULL DEFAULT 'office',
    "line1" VARCHAR(300),
    "line2" VARCHAR(300),
    "city" CITEXT,
    "region" VARCHAR(150),
    "postal_code" VARCHAR(20),
    "country_code" CHAR(2),
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "sort" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "address_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tag_assignment" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "tag_id" UUID NOT NULL,
    "party_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tag_assignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "record_share" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "party_id" UUID NOT NULL,
    "grantee_member_id" UUID,
    "grantee_team_id" UUID,
    "access" "share_access" NOT NULL,
    "expires_at" TIMESTAMPTZ(6),
    "granted_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "record_share_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "duplicate_candidate" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "record_a_id" UUID NOT NULL,
    "record_b_id" UUID NOT NULL,
    "score" SMALLINT NOT NULL,
    "reasons" TEXT[],
    "status" "duplicate_status" NOT NULL DEFAULT 'open',
    "resolved_by" UUID,
    "resolved_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "duplicate_candidate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "merge_record" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "survivor_id" UUID NOT NULL,
    "merged_id" UUID NOT NULL,
    "merged_name" VARCHAR(300) NOT NULL,
    "field_decisions" JSONB NOT NULL,
    "snapshot" JSONB,
    "moved" JSONB,
    "merged_by" UUID,
    "merged_at" TIMESTAMPTZ(6) NOT NULL,
    "reverted_at" TIMESTAMPTZ(6),
    "reverted_by" UUID,

    CONSTRAINT "merge_record_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "note" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "body" JSONB NOT NULL,
    "body_text" TEXT NOT NULL,
    "visibility" "note_visibility" NOT NULL DEFAULT 'shared',
    "is_pinned" BOOLEAN NOT NULL DEFAULT false,
    "author_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "deleted_at" TIMESTAMPTZ(6),
    "deleted_by" UUID,

    CONSTRAINT "note_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "note_link" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "note_id" UUID NOT NULL,
    "party_id" UUID NOT NULL,

    CONSTRAINT "note_link_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "file" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "storage_key" VARCHAR(300) NOT NULL,
    "filename" VARCHAR(255) NOT NULL,
    "mime_type" VARCHAR(150) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" CHAR(64),
    "scan_status" "file_scan_status" NOT NULL DEFAULT 'uploading',
    "visibility" "file_visibility" NOT NULL DEFAULT 'normal',
    "uploaded_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(6),
    "deleted_by" UUID,

    CONSTRAINT "file_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "file_link" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "party_id" UUID NOT NULL,

    CONSTRAINT "file_link_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "timeline_entry" (
    "id" UUID NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "organization_id" UUID NOT NULL,
    "entry_type" VARCHAR(40) NOT NULL,
    "actor_type" "actor_type" NOT NULL,
    "actor_id" VARCHAR(200),
    "source_type" VARCHAR(40),
    "source_id" UUID,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "author_private_member_id" UUID,

    CONSTRAINT "timeline_entry_pkey" PRIMARY KEY ("id","occurred_at")
);

-- CreateTable
CREATE TABLE "timeline_entry_link" (
    "organization_id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "party_id" UUID NOT NULL,

    CONSTRAINT "timeline_entry_link_pkey" PRIMARY KEY ("entry_id","party_id","occurred_at")
);

-- CreateTable
CREATE TABLE "search_document" (
    "organization_id" UUID NOT NULL,
    "entity_type" VARCHAR(40) NOT NULL,
    "entity_id" UUID NOT NULL,
    "title" VARCHAR(300) NOT NULL,
    "subtitle" VARCHAR(400),
    "title_key" VARCHAR(300) NOT NULL,
    "text" TEXT NOT NULL,
    "owner_id" UUID,
    "team_id" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "search_document_pkey" PRIMARY KEY ("organization_id","entity_type","entity_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "custom_field_definition_organization_id_entity_type_key_key" ON "custom_field_definition"("organization_id", "entity_type", "key");

-- CreateIndex
CREATE INDEX "saved_view_organization_id_owner_id_entity_type_idx" ON "saved_view"("organization_id", "owner_id", "entity_type");

-- CreateIndex
CREATE UNIQUE INDEX "saved_view_owner_id_entity_type_name_key" ON "saved_view"("owner_id", "entity_type", "name");

-- CreateIndex
CREATE UNIQUE INDEX "tag_organization_id_name_key" ON "tag"("organization_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "tag_organization_id_id_key" ON "tag"("organization_id", "id");

-- CreateIndex
CREATE INDEX "party_organization_id_name_key_id_idx" ON "party"("organization_id", "name_key", "id");

-- CreateIndex
CREATE INDEX "party_organization_id_kind_name_key_id_idx" ON "party"("organization_id", "kind", "name_key", "id");

-- CreateIndex
CREATE INDEX "party_organization_id_updated_at_id_idx" ON "party"("organization_id", "updated_at" DESC, "id");

-- CreateIndex
CREATE INDEX "party_organization_id_created_at_id_idx" ON "party"("organization_id", "created_at" DESC, "id");

-- CreateIndex
CREATE INDEX "party_organization_id_owner_id_name_key_idx" ON "party"("organization_id", "owner_id", "name_key");

-- CreateIndex
CREATE INDEX "party_organization_id_team_id_name_key_idx" ON "party"("organization_id", "team_id", "name_key");

-- CreateIndex
CREATE INDEX "party_organization_id_match_key_idx" ON "party"("organization_id", "match_key");

-- CreateIndex
CREATE INDEX "party_organization_id_deleted_at_idx" ON "party"("organization_id", "deleted_at");

-- CreateIndex
CREATE INDEX "party_organization_id_merged_into_id_idx" ON "party"("organization_id", "merged_into_id");

-- CreateIndex
CREATE UNIQUE INDEX "party_organization_id_id_key" ON "party"("organization_id", "id");

-- CreateIndex
CREATE INDEX "company_organization_id_domain_idx" ON "company"("organization_id", "domain");

-- CreateIndex
CREATE INDEX "company_organization_id_tax_id_key_idx" ON "company"("organization_id", "tax_id_key");

-- CreateIndex
CREATE INDEX "company_organization_id_parent_company_id_idx" ON "company"("organization_id", "parent_company_id");

-- CreateIndex
CREATE UNIQUE INDEX "company_organization_id_party_id_key" ON "company"("organization_id", "party_id");

-- CreateIndex
CREATE UNIQUE INDEX "person_organization_id_party_id_key" ON "person"("organization_id", "party_id");

-- CreateIndex
CREATE INDEX "party_relationship_organization_id_person_id_idx" ON "party_relationship"("organization_id", "person_id");

-- CreateIndex
CREATE INDEX "party_relationship_organization_id_company_id_idx" ON "party_relationship"("organization_id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "party_relationship_organization_id_id_key" ON "party_relationship"("organization_id", "id");

-- CreateIndex
CREATE INDEX "party_relationship_role_organization_id_contact_role_id_idx" ON "party_relationship_role"("organization_id", "contact_role_id");

-- CreateIndex
CREATE INDEX "contact_point_organization_id_type_normalized_value_idx" ON "contact_point"("organization_id", "type", "normalized_value");

-- CreateIndex
CREATE INDEX "contact_point_organization_id_party_id_idx" ON "contact_point"("organization_id", "party_id");

-- CreateIndex
CREATE INDEX "address_organization_id_party_id_idx" ON "address"("organization_id", "party_id");

-- CreateIndex
CREATE INDEX "address_organization_id_city_idx" ON "address"("organization_id", "city");

-- CreateIndex
CREATE INDEX "address_organization_id_country_code_idx" ON "address"("organization_id", "country_code");

-- CreateIndex
CREATE INDEX "tag_assignment_organization_id_party_id_idx" ON "tag_assignment"("organization_id", "party_id");

-- CreateIndex
CREATE INDEX "tag_assignment_organization_id_tag_id_idx" ON "tag_assignment"("organization_id", "tag_id");

-- CreateIndex
CREATE UNIQUE INDEX "tag_assignment_tag_id_party_id_key" ON "tag_assignment"("tag_id", "party_id");

-- CreateIndex
CREATE INDEX "record_share_organization_id_grantee_member_id_idx" ON "record_share"("organization_id", "grantee_member_id");

-- CreateIndex
CREATE INDEX "record_share_organization_id_grantee_team_id_idx" ON "record_share"("organization_id", "grantee_team_id");

-- CreateIndex
CREATE UNIQUE INDEX "record_share_party_id_grantee_member_id_key" ON "record_share"("party_id", "grantee_member_id");

-- CreateIndex
CREATE UNIQUE INDEX "record_share_party_id_grantee_team_id_key" ON "record_share"("party_id", "grantee_team_id");

-- CreateIndex
CREATE INDEX "duplicate_candidate_organization_id_status_score_idx" ON "duplicate_candidate"("organization_id", "status", "score" DESC);

-- CreateIndex
CREATE INDEX "duplicate_candidate_organization_id_record_b_id_idx" ON "duplicate_candidate"("organization_id", "record_b_id");

-- CreateIndex
CREATE UNIQUE INDEX "duplicate_candidate_organization_id_record_a_id_record_b_id_key" ON "duplicate_candidate"("organization_id", "record_a_id", "record_b_id");

-- CreateIndex
CREATE INDEX "merge_record_organization_id_survivor_id_merged_at_idx" ON "merge_record"("organization_id", "survivor_id", "merged_at" DESC);

-- CreateIndex
CREATE INDEX "merge_record_organization_id_merged_at_idx" ON "merge_record"("organization_id", "merged_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "note_organization_id_id_key" ON "note"("organization_id", "id");

-- CreateIndex
CREATE INDEX "note_link_organization_id_party_id_idx" ON "note_link"("organization_id", "party_id");

-- CreateIndex
CREATE UNIQUE INDEX "note_link_note_id_party_id_key" ON "note_link"("note_id", "party_id");

-- CreateIndex
CREATE UNIQUE INDEX "file_storage_key_key" ON "file"("storage_key");

-- CreateIndex
CREATE INDEX "file_organization_id_scan_status_created_at_idx" ON "file"("organization_id", "scan_status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "file_organization_id_id_key" ON "file"("organization_id", "id");

-- CreateIndex
CREATE INDEX "file_link_organization_id_party_id_idx" ON "file_link"("organization_id", "party_id");

-- CreateIndex
CREATE UNIQUE INDEX "file_link_file_id_party_id_key" ON "file_link"("file_id", "party_id");

-- CreateIndex
CREATE INDEX "timeline_entry_organization_id_source_type_source_id_idx" ON "timeline_entry"("organization_id", "source_type", "source_id");

-- CreateIndex
CREATE UNIQUE INDEX "timeline_entry_organization_id_id_occurred_at_key" ON "timeline_entry"("organization_id", "id", "occurred_at");

-- CreateIndex
CREATE INDEX "timeline_entry_link_organization_id_party_id_occurred_at_idx" ON "timeline_entry_link"("organization_id", "party_id", "occurred_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "list_value_organization_id_id_key" ON "list_value"("organization_id", "id");

-- AddForeignKey
ALTER TABLE "saved_view" ADD CONSTRAINT "saved_view_organization_id_owner_id_fkey" FOREIGN KEY ("organization_id", "owner_id") REFERENCES "member"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "party" ADD CONSTRAINT "party_organization_id_owner_id_fkey" FOREIGN KEY ("organization_id", "owner_id") REFERENCES "member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "party" ADD CONSTRAINT "party_organization_id_team_id_fkey" FOREIGN KEY ("organization_id", "team_id") REFERENCES "team"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "party" ADD CONSTRAINT "party_organization_id_industry_id_fkey" FOREIGN KEY ("organization_id", "industry_id") REFERENCES "list_value"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "party" ADD CONSTRAINT "party_organization_id_segment_id_fkey" FOREIGN KEY ("organization_id", "segment_id") REFERENCES "list_value"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "party" ADD CONSTRAINT "party_organization_id_payment_terms_id_fkey" FOREIGN KEY ("organization_id", "payment_terms_id") REFERENCES "list_value"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "party" ADD CONSTRAINT "party_organization_id_merged_into_id_fkey" FOREIGN KEY ("organization_id", "merged_into_id") REFERENCES "party"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "company" ADD CONSTRAINT "company_organization_id_party_id_fkey" FOREIGN KEY ("organization_id", "party_id") REFERENCES "party"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "company" ADD CONSTRAINT "company_organization_id_size_id_fkey" FOREIGN KEY ("organization_id", "size_id") REFERENCES "list_value"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "company" ADD CONSTRAINT "company_organization_id_parent_company_id_fkey" FOREIGN KEY ("organization_id", "parent_company_id") REFERENCES "company"("organization_id", "party_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "person" ADD CONSTRAINT "person_organization_id_party_id_fkey" FOREIGN KEY ("organization_id", "party_id") REFERENCES "party"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "party_relationship" ADD CONSTRAINT "party_relationship_organization_id_person_id_fkey" FOREIGN KEY ("organization_id", "person_id") REFERENCES "person"("organization_id", "party_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "party_relationship" ADD CONSTRAINT "party_relationship_organization_id_company_id_fkey" FOREIGN KEY ("organization_id", "company_id") REFERENCES "company"("organization_id", "party_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "party_relationship_role" ADD CONSTRAINT "party_relationship_role_organization_id_relationship_id_fkey" FOREIGN KEY ("organization_id", "relationship_id") REFERENCES "party_relationship"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "party_relationship_role" ADD CONSTRAINT "party_relationship_role_organization_id_contact_role_id_fkey" FOREIGN KEY ("organization_id", "contact_role_id") REFERENCES "list_value"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contact_point" ADD CONSTRAINT "contact_point_organization_id_party_id_fkey" FOREIGN KEY ("organization_id", "party_id") REFERENCES "party"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "address" ADD CONSTRAINT "address_organization_id_party_id_fkey" FOREIGN KEY ("organization_id", "party_id") REFERENCES "party"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tag_assignment" ADD CONSTRAINT "tag_assignment_organization_id_tag_id_fkey" FOREIGN KEY ("organization_id", "tag_id") REFERENCES "tag"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tag_assignment" ADD CONSTRAINT "tag_assignment_organization_id_party_id_fkey" FOREIGN KEY ("organization_id", "party_id") REFERENCES "party"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "record_share" ADD CONSTRAINT "record_share_organization_id_party_id_fkey" FOREIGN KEY ("organization_id", "party_id") REFERENCES "party"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "record_share" ADD CONSTRAINT "record_share_organization_id_grantee_member_id_fkey" FOREIGN KEY ("organization_id", "grantee_member_id") REFERENCES "member"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "record_share" ADD CONSTRAINT "record_share_organization_id_grantee_team_id_fkey" FOREIGN KEY ("organization_id", "grantee_team_id") REFERENCES "team"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "note" ADD CONSTRAINT "note_organization_id_author_id_fkey" FOREIGN KEY ("organization_id", "author_id") REFERENCES "member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "note_link" ADD CONSTRAINT "note_link_organization_id_note_id_fkey" FOREIGN KEY ("organization_id", "note_id") REFERENCES "note"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "note_link" ADD CONSTRAINT "note_link_organization_id_party_id_fkey" FOREIGN KEY ("organization_id", "party_id") REFERENCES "party"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "file" ADD CONSTRAINT "file_organization_id_uploaded_by_fkey" FOREIGN KEY ("organization_id", "uploaded_by") REFERENCES "member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "file_link" ADD CONSTRAINT "file_link_organization_id_file_id_fkey" FOREIGN KEY ("organization_id", "file_id") REFERENCES "file"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "file_link" ADD CONSTRAINT "file_link_organization_id_party_id_fkey" FOREIGN KEY ("organization_id", "party_id") REFERENCES "party"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "timeline_entry_link" ADD CONSTRAINT "timeline_entry_link_organization_id_entry_id_occurred_at_fkey" FOREIGN KEY ("organization_id", "entry_id", "occurred_at") REFERENCES "timeline_entry"("organization_id", "id", "occurred_at") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "timeline_entry_link" ADD CONSTRAINT "timeline_entry_link_organization_id_party_id_fkey" FOREIGN KEY ("organization_id", "party_id") REFERENCES "party"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;


-- ── Orden por nombre independiente del idioma del servidor ─────
ALTER TABLE "party" ALTER COLUMN "name_key" TYPE VARCHAR(300) COLLATE "C";

-- ── Restricciones que Prisma no expresa ────────────────────────
-- Identificación fiscal única (D32). `tax_id_unique` lo mantiene la aplicación: es falso en
-- sucursales, unidades de negocio y registros en la papelera.
CREATE UNIQUE INDEX "company_tax_id_unique" ON "company"("organization_id", "tax_id_key")
  WHERE "tax_id_unique";
ALTER TABLE "company" ADD CONSTRAINT "company_not_own_parent" CHECK ("parent_company_id" <> "party_id");

CREATE UNIQUE INDEX "party_relationship_one_current" ON "party_relationship"("person_id", "company_id")
  WHERE "status" = 'current';
CREATE UNIQUE INDEX "party_relationship_one_primary_contact" ON "party_relationship"("company_id")
  WHERE "is_primary_contact";
CREATE UNIQUE INDEX "party_relationship_one_primary_company" ON "party_relationship"("person_id")
  WHERE "is_primary_company";
-- Una relación finalizada no puede ser la principal.
ALTER TABLE "party_relationship" ADD CONSTRAINT "party_relationship_primary_is_current"
  CHECK ("status" = 'current' OR NOT ("is_primary_contact" OR "is_primary_company"));

ALTER TABLE "record_share" ADD CONSTRAINT "record_share_one_grantee"
  CHECK (num_nonnulls("grantee_member_id", "grantee_team_id") = 1);
ALTER TABLE "duplicate_candidate" ADD CONSTRAINT "duplicate_candidate_ordered"
  CHECK ("record_a_id" < "record_b_id");

-- Trigramas: sólo los usan las funciones SECURITY DEFINER de abajo. Bajo RLS, los operadores que no
-- son leakproof (LIKE, %) no pueden resolverse con un índice.
CREATE INDEX "search_document_text_trgm" ON "search_document" USING gin ("text" gin_trgm_ops);
CREATE INDEX "party_match_key_trgm" ON "party" USING gin ("match_key" gin_trgm_ops)
  WHERE "deleted_at" IS NULL;

-- ── Privilegios y RLS ──────────────────────────────────────────
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'custom_field_definition', 'saved_view', 'tag', 'party', 'company', 'person',
    'party_relationship', 'party_relationship_role', 'contact_point', 'address', 'tag_assignment',
    'record_share', 'duplicate_candidate', 'merge_record', 'note', 'note_link', 'file', 'file_link',
    'timeline_entry', 'timeline_entry_link', 'search_document'
  ] LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO crm_app '
      'USING (organization_id = app_current_org()) '
      'WITH CHECK (organization_id = app_current_org())', t);
  END LOOP;
  -- Lectura del rol de las funciones de búsqueda; ellas filtran por app_current_org().
  FOREACH t IN ARRAY ARRAY['search_document', 'party', 'record_share'] LOOP
    EXECUTE format('GRANT SELECT ON %I TO crm_system', t);
    EXECUTE format('CREATE POLICY system_access ON %I FOR SELECT TO crm_system USING (true)', t);
  END LOOP;
END
$$;

-- ── Búsqueda ───────────────────────────────────────────────────
-- Devuelve los registros de la organización actual cuyo texto contiene todas las palabras, limitados
-- al alcance indicado. Sin coincidencias exactas, admite errores de tipeo en el título.
-- `p_all` = alcance organización; si no, responsable, equipo o registro compartido.
CREATE OR REPLACE FUNCTION app_search(
  p_type text, p_words text[], p_member uuid, p_all boolean,
  p_owner_ids uuid[], p_team_ids uuid[], p_share_team_ids uuid[], p_limit integer
)
  RETURNS TABLE (entity_id uuid, rank real)
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  v_org uuid := app_current_org();
  v_query text := array_to_string(p_words, ' ');
  v_like text := '';
  v_word text;
  v_access text := 'true';
  v_sql text;
BEGIN
  IF v_org IS NULL OR coalesce(array_length(p_words, 1), 0) = 0 THEN
    RETURN;
  END IF;
  FOREACH v_word IN ARRAY p_words LOOP
    v_like := v_like || format(' AND d.text LIKE %L',
      '%' || replace(replace(replace(v_word, '\', '\\'), '%', '\%'), '_', '\_') || '%');
  END LOOP;
  IF NOT p_all THEN
    v_access := '(d.owner_id = ANY($4) OR d.team_id = ANY($5)
      OR ($2 = ''party'' AND EXISTS (
        SELECT 1 FROM record_share s
         WHERE s.organization_id = $1 AND s.party_id = d.entity_id
           AND (s.grantee_member_id = $6 OR s.grantee_team_id = ANY($7))
           AND (s.expires_at IS NULL OR s.expires_at > now()))))';
  END IF;
  v_sql := 'SELECT d.entity_id,
      ((CASE WHEN d.title_key = $3 THEN 3
             WHEN starts_with(d.title_key, $3) THEN 2
             WHEN strpos('' '' || d.title_key, '' '' || $3) > 0 THEN 1
             ELSE 0 END)
       + similarity(d.title_key, $3)
       + (CASE WHEN d.owner_id = $6 THEN 0.5 ELSE 0 END))::real AS rank
    FROM search_document d
   WHERE d.organization_id = $1 AND d.entity_type = $2 AND ' || v_access;
  RETURN QUERY EXECUTE v_sql || v_like || ' ORDER BY rank DESC, d.updated_at DESC LIMIT $8'
    USING v_org, p_type, v_query, p_owner_ids, p_team_ids, p_member, p_share_team_ids, p_limit;
  IF NOT FOUND AND length(v_query) >= 4 THEN
    RETURN QUERY EXECUTE v_sql || ' AND $3 <% d.text AND word_similarity($3, d.title_key) > 0.5
      ORDER BY rank DESC, d.updated_at DESC LIMIT $8'
      USING v_org, p_type, v_query, p_owner_ids, p_team_ids, p_member, p_share_team_ids, p_limit;
  END IF;
END
$$;

-- Registros activos del mismo tipo con nombre parecido (detección de duplicados).
CREATE OR REPLACE FUNCTION app_similar_parties(
  p_kind party_kind, p_key text, p_exclude uuid, p_limit integer
)
  RETURNS TABLE (party_id uuid, score real)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  SET pg_trgm.similarity_threshold = 0.6
AS $$
  SELECT p.id, similarity(p.match_key, p_key)
    FROM party p
   WHERE p.organization_id = app_current_org() AND p.deleted_at IS NULL
     AND p.kind = p_kind AND p.match_key % p_key
     AND (p_exclude IS NULL OR p.id <> p_exclude)
   ORDER BY similarity(p.match_key, p_key) DESC, p.id
   LIMIT p_limit
$$;

DO $$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'app_search(text, text[], uuid, boolean, uuid[], uuid[], uuid[], integer)',
    'app_similar_parties(party_kind, text, uuid, integer)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO crm_system', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO crm_app', f);
  END LOOP;
END
$$;
