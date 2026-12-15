-- =============================================================================
-- E1 · Acceso: roles del CRM, permisos, excepciones y equipos
--   1. DDL generado por Prisma
--   2. Grants, RLS y políticas (SQL manual; ver docs/arquitectura.md §7 y §9)
-- Las FK entre tablas de tenant son compuestas (organization_id, id): PostgreSQL comprueba las FK
-- sin pasar por RLS, y así una fila nunca puede referenciar a otra organización.
-- =============================================================================

-- CreateEnum
CREATE TYPE "permission_scope" AS ENUM ('none', 'own', 'team', 'org');

-- CreateEnum
CREATE TYPE "override_effect" AS ENUM ('grant', 'restrict');

-- CreateEnum
CREATE TYPE "team_role" AS ENUM ('member', 'supervisor');

-- AlterTable
ALTER TABLE "member" ADD COLUMN     "role_id" UUID;

-- AlterTable
ALTER TABLE "org_settings" ADD COLUMN     "bootstrap_admin_ids" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "role" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "key" VARCHAR(80) NOT NULL,
    "name" JSONB NOT NULL,
    "description" VARCHAR(500),
    "is_template_derived" BOOLEAN NOT NULL DEFAULT false,
    "is_locked" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "role_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "role_permission" (
    "organization_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "permission_key" VARCHAR(100) NOT NULL,
    "scope" "permission_scope" NOT NULL,

    CONSTRAINT "role_permission_pkey" PRIMARY KEY ("role_id","permission_key")
);

-- CreateTable
CREATE TABLE "permission_override" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "permission_key" VARCHAR(100) NOT NULL,
    "effect" "override_effect" NOT NULL,
    "scope" "permission_scope" NOT NULL,
    "expires_at" TIMESTAMPTZ(6),
    "reason" VARCHAR(500) NOT NULL,
    "granted_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "permission_override_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "team" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" CITEXT NOT NULL,
    "description" VARCHAR(500),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "team_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "team_membership" (
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "team_role" "team_role" NOT NULL,

    CONSTRAINT "team_membership_pkey" PRIMARY KEY ("team_id","member_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "role_organization_id_key_key" ON "role"("organization_id", "key");

-- CreateIndex
CREATE UNIQUE INDEX "role_organization_id_id_key" ON "role"("organization_id", "id");

-- CreateIndex
CREATE INDEX "role_permission_organization_id_role_id_idx" ON "role_permission"("organization_id", "role_id");

-- CreateIndex
CREATE INDEX "permission_override_organization_id_member_id_idx" ON "permission_override"("organization_id", "member_id");

-- CreateIndex
CREATE UNIQUE INDEX "permission_override_member_id_permission_key_effect_key" ON "permission_override"("member_id", "permission_key", "effect");

-- CreateIndex
CREATE UNIQUE INDEX "team_organization_id_name_key" ON "team"("organization_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "team_organization_id_id_key" ON "team"("organization_id", "id");

-- CreateIndex
CREATE INDEX "team_membership_organization_id_member_id_idx" ON "team_membership"("organization_id", "member_id");

-- CreateIndex
CREATE INDEX "member_organization_id_role_id_idx" ON "member"("organization_id", "role_id");

-- CreateIndex
CREATE UNIQUE INDEX "member_organization_id_id_key" ON "member"("organization_id", "id");

-- AddForeignKey
ALTER TABLE "member" ADD CONSTRAINT "member_role_fkey" FOREIGN KEY ("organization_id", "role_id") REFERENCES "role"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "role_permission" ADD CONSTRAINT "role_permission_organization_id_role_id_fkey" FOREIGN KEY ("organization_id", "role_id") REFERENCES "role"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "permission_override" ADD CONSTRAINT "permission_override_organization_id_member_id_fkey" FOREIGN KEY ("organization_id", "member_id") REFERENCES "member"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "team_membership" ADD CONSTRAINT "team_membership_organization_id_team_id_fkey" FOREIGN KEY ("organization_id", "team_id") REFERENCES "team"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "team_membership" ADD CONSTRAINT "team_membership_organization_id_member_id_fkey" FOREIGN KEY ("organization_id", "member_id") REFERENCES "member"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;


-- =============================================================================
-- Grants
-- =============================================================================
GRANT SELECT, INSERT, UPDATE, DELETE ON role, role_permission, team, team_membership TO crm_app;
-- Una excepción no se edita: se quita y se crea otra (queda en auditoría).
GRANT SELECT, INSERT, DELETE ON permission_override TO crm_app;

-- =============================================================================
-- Row Level Security (ENABLE + FORCE)
-- =============================================================================
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'role', 'role_permission', 'permission_override', 'team', 'team_membership'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO crm_app '
      'USING (organization_id = app_current_org()) '
      'WITH CHECK (organization_id = app_current_org())', t);
  END LOOP;
END
$$;
