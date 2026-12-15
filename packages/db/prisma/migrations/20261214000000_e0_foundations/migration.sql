-- =============================================================================
-- E0 · Fundaciones técnicas
--   1. Extensiones
--   2. DDL generado por Prisma (prisma migrate diff --from-empty)
--   3. Roles, grants, RLS, políticas y funciones SECURITY DEFINER (SQL manual,
--      no rastreado por Prisma; ver docs/arquitectura.md §7).
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;

-- CreateEnum
CREATE TYPE "organization_status" AS ENUM ('active', 'suspended', 'product_disabled', 'deleted');

-- CreateEnum
CREATE TYPE "member_status" AS ENUM ('active', 'deactivated', 'no_crm_access');

-- CreateEnum
CREATE TYPE "theme_preference" AS ENUM ('light', 'dark', 'system');

-- CreateEnum
CREATE TYPE "density_preference" AS ENUM ('comfortable', 'compact');

-- CreateEnum
CREATE TYPE "actor_type" AS ENUM ('member', 'system', 'automation', 'import', 'api', 'platform');

-- CreateEnum
CREATE TYPE "audit_category" AS ENUM ('data', 'assignment', 'permissions', 'administration', 'security', 'automation', 'data_exchange');

-- CreateEnum
CREATE TYPE "platform_event_status" AS ENUM ('received', 'processed', 'ignored', 'failed');

-- CreateTable
CREATE TABLE "organization_ref" (
    "id" UUID NOT NULL,
    "platform_org_id" VARCHAR(200) NOT NULL,
    "name" VARCHAR(300) NOT NULL,
    "status" "organization_status" NOT NULL,
    "entitlements" JSONB NOT NULL DEFAULT '{}',
    "entitlements_synced_at" TIMESTAMPTZ(6),
    "provisioned_at" TIMESTAMPTZ(6),
    "synced_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "organization_ref_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "org_settings" (
    "organization_id" UUID NOT NULL,
    "base_currency" CHAR(3),
    "default_locale" VARCHAR(20) NOT NULL,
    "timezone" VARCHAR(64) NOT NULL,
    "fiscal_year_start_month" SMALLINT NOT NULL DEFAULT 1,
    "week_start" SMALLINT NOT NULL DEFAULT 1,
    "sector_template_key" VARCHAR(50),
    "permission_version" INTEGER NOT NULL DEFAULT 0,
    "feature_flags" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "org_settings_pkey" PRIMARY KEY ("organization_id")
);

-- CreateTable
CREATE TABLE "member" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "platform_user_id" VARCHAR(200) NOT NULL,
    "display_name" VARCHAR(300) NOT NULL,
    "email" CITEXT NOT NULL,
    "avatar_url" VARCHAR(2000),
    "locale" VARCHAR(20),
    "timezone" VARCHAR(64),
    "platform_roles" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "member_status" NOT NULL,
    "last_seen_at" TIMESTAMPTZ(6),
    "synced_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "member_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_preference" (
    "member_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "theme" "theme_preference" NOT NULL DEFAULT 'system',
    "density" "density_preference" NOT NULL DEFAULT 'comfortable',
    "locale" VARCHAR(20),
    "timezone" VARCHAR(64),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "user_preference_pkey" PRIMARY KEY ("member_id")
);

-- CreateTable
CREATE TABLE "list_value" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "list_key" VARCHAR(60) NOT NULL,
    "key" VARCHAR(80) NOT NULL,
    "label" JSONB NOT NULL,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "color" VARCHAR(20),
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "list_value_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_log" (
    "id" UUID NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "organization_id" UUID NOT NULL,
    "actor_type" "actor_type" NOT NULL,
    "actor_id" VARCHAR(200),
    "category" "audit_category" NOT NULL,
    "action" VARCHAR(100) NOT NULL,
    "entity_type" VARCHAR(60) NOT NULL,
    "entity_id" VARCHAR(200),
    "changes" JSONB,
    "context" JSONB,
    "request_id" VARCHAR(100),
    "ip" VARCHAR(64),
    "user_agent" VARCHAR(500),

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id","occurred_at")
);

-- CreateTable
CREATE TABLE "domain_event" (
    "id" UUID NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "organization_id" UUID NOT NULL,
    "event_type" VARCHAR(100) NOT NULL,
    "schema_version" INTEGER NOT NULL DEFAULT 1,
    "entity_type" VARCHAR(60) NOT NULL,
    "entity_id" VARCHAR(200) NOT NULL,
    "actor_type" "actor_type" NOT NULL,
    "actor_id" VARCHAR(200),
    "request_id" VARCHAR(100),
    "payload" JSONB NOT NULL DEFAULT '{}',
    "claimed_until" TIMESTAMPTZ(6),
    "dispatched_at" TIMESTAMPTZ(6),

    CONSTRAINT "domain_event_pkey" PRIMARY KEY ("id","occurred_at")
);

-- CreateTable
CREATE TABLE "consumer_receipt" (
    "event_id" UUID NOT NULL,
    "consumer" VARCHAR(100) NOT NULL,
    "organization_id" UUID NOT NULL,
    "processed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "consumer_receipt_pkey" PRIMARY KEY ("event_id","consumer")
);

-- CreateTable
CREATE TABLE "platform_event_receipt" (
    "event_id" VARCHAR(200) NOT NULL,
    "event_type" VARCHAR(100) NOT NULL,
    "platform_org_id" VARCHAR(200) NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(6),
    "status" "platform_event_status" NOT NULL DEFAULT 'received',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" VARCHAR(2000),

    CONSTRAINT "platform_event_receipt_pkey" PRIMARY KEY ("event_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "organization_ref_platform_org_id_key" ON "organization_ref"("platform_org_id");

-- CreateIndex
CREATE INDEX "member_organization_id_status_idx" ON "member"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "member_organization_id_platform_user_id_key" ON "member"("organization_id", "platform_user_id");

-- CreateIndex
CREATE INDEX "user_preference_organization_id_idx" ON "user_preference"("organization_id");

-- CreateIndex
CREATE INDEX "list_value_organization_id_list_key_sort_idx" ON "list_value"("organization_id", "list_key", "sort");

-- CreateIndex
CREATE UNIQUE INDEX "list_value_organization_id_list_key_key_key" ON "list_value"("organization_id", "list_key", "key");

-- CreateIndex
CREATE INDEX "audit_log_organization_id_entity_type_entity_id_occurred_at_idx" ON "audit_log"("organization_id", "entity_type", "entity_id", "occurred_at" DESC);

-- CreateIndex
CREATE INDEX "audit_log_organization_id_occurred_at_idx" ON "audit_log"("organization_id", "occurred_at" DESC);

-- CreateIndex
CREATE INDEX "audit_log_organization_id_actor_id_occurred_at_idx" ON "audit_log"("organization_id", "actor_id", "occurred_at" DESC);

-- CreateIndex
CREATE INDEX "domain_event_dispatched_at_occurred_at_idx" ON "domain_event"("dispatched_at", "occurred_at");

-- CreateIndex
CREATE INDEX "domain_event_organization_id_entity_type_entity_id_idx" ON "domain_event"("organization_id", "entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "consumer_receipt_organization_id_idx" ON "consumer_receipt"("organization_id");

-- CreateIndex
CREATE INDEX "platform_event_receipt_platform_org_id_received_at_idx" ON "platform_event_receipt"("platform_org_id", "received_at");

-- AddForeignKey
ALTER TABLE "org_settings" ADD CONSTRAINT "org_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization_ref"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member" ADD CONSTRAINT "member_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization_ref"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_preference" ADD CONSTRAINT "user_preference_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "member"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- =============================================================================
-- Roles
--   crm_app     : rol de la aplicación (NOBYPASSRLS). El usuario de conexión
--                 (crm_app_user) es miembro y se crea fuera de las migraciones.
--   crm_system  : dueño de funciones SECURITY DEFINER para trabajo de sistema
--                 entre organizaciones. NOLOGIN, sin BYPASSRLS.
-- =============================================================================
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'crm_app') THEN
    CREATE ROLE crm_app NOLOGIN NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'crm_system') THEN
    CREATE ROLE crm_system NOLOGIN NOBYPASSRLS;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO crm_app, crm_system;

-- Contexto de organización por transacción (SET LOCAL app.org_id).
CREATE OR REPLACE FUNCTION app_current_org() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
AS $$ SELECT NULLIF(current_setting('app.org_id', true), '')::uuid $$;

REVOKE ALL ON FUNCTION app_current_org() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_current_org() TO crm_app, crm_system;

-- =============================================================================
-- Grants
-- =============================================================================
GRANT SELECT, INSERT, UPDATE ON organization_ref TO crm_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON org_settings, member, user_preference, list_value TO crm_app;
GRANT SELECT, INSERT ON consumer_receipt TO crm_app;
-- Append-only: la aplicación solo inserta y lee.
GRANT SELECT, INSERT ON audit_log TO crm_app;
GRANT SELECT, INSERT ON domain_event TO crm_app;
-- Tabla de sistema (sin organization_id interno; deduplicación de eventos de plataforma).
GRANT SELECT, INSERT, UPDATE ON platform_event_receipt TO crm_app;

GRANT SELECT ON organization_ref TO crm_system;
GRANT SELECT, UPDATE ON domain_event TO crm_system;

-- =============================================================================
-- Row Level Security (ENABLE + FORCE)
-- =============================================================================
ALTER TABLE organization_ref ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_ref FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON organization_ref TO crm_app
  USING (id = app_current_org()) WITH CHECK (id = app_current_org());
CREATE POLICY system_access ON organization_ref FOR SELECT TO crm_system USING (true);

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'org_settings', 'member', 'user_preference', 'list_value',
    'audit_log', 'domain_event', 'consumer_receipt'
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

CREATE POLICY system_access ON domain_event TO crm_system USING (true) WITH CHECK (true);

-- =============================================================================
-- Inmutabilidad de auditoría (defensa en profundidad además de los grants)
-- =============================================================================
CREATE OR REPLACE FUNCTION audit_log_immutable() RETURNS trigger
  LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only' USING ERRCODE = 'insufficient_privilege';
END
$$;

CREATE TRIGGER audit_log_no_update_delete
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();

-- =============================================================================
-- Funciones de sistema (SECURITY DEFINER, dueño crm_system)
-- =============================================================================

-- Resuelve el id interno a partir del id global de la plataforma.
CREATE OR REPLACE FUNCTION app_resolve_organization(p_platform_org_id text)
  RETURNS TABLE (id uuid, status organization_status)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT o.id, o.status FROM organization_ref o WHERE o.platform_org_id = p_platform_org_id
$$;

-- Lista organizaciones para tareas periódicas (reconciliación de miembros).
CREATE OR REPLACE FUNCTION app_list_organizations()
  RETURNS TABLE (id uuid, platform_org_id varchar, status organization_status)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT o.id, o.platform_org_id, o.status FROM organization_ref o ORDER BY o.id
$$;

-- Reclama eventos pendientes del outbox con lease (multi-instancia segura).
CREATE OR REPLACE FUNCTION app_outbox_claim(p_limit integer, p_lease_seconds integer)
  RETURNS SETOF domain_event
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  UPDATE domain_event d
     SET claimed_until = now() + make_interval(secs => p_lease_seconds)
   WHERE (d.id, d.occurred_at) IN (
     SELECT e.id, e.occurred_at
       FROM domain_event e
      WHERE e.dispatched_at IS NULL
        AND (e.claimed_until IS NULL OR e.claimed_until < now())
      ORDER BY e.occurred_at, e.id
      LIMIT LEAST(GREATEST(p_limit, 1), 500)
      FOR UPDATE SKIP LOCKED
   )
  RETURNING d.*
$$;

-- Marca eventos como despachados (idempotente).
CREATE OR REPLACE FUNCTION app_outbox_mark_dispatched(p_ids uuid[])
  RETURNS integer
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  WITH updated AS (
    UPDATE domain_event
       SET dispatched_at = now(), claimed_until = NULL
     WHERE id = ANY(p_ids) AND dispatched_at IS NULL
    RETURNING 1
  )
  SELECT count(*)::integer FROM updated
$$;

DO $$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'app_resolve_organization(text)',
    'app_list_organizations()',
    'app_outbox_claim(integer, integer)',
    'app_outbox_mark_dispatched(uuid[])'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO crm_system', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO crm_app', f);
  END LOOP;
END
$$;
