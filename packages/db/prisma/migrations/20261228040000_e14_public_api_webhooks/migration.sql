-- E14 (D24): API pública y webhooks. Las credenciales las emite la plataforma; el CRM registra cada
-- cliente con una cuenta técnica (member con status `integration`), su rol y sus alcances.
-- ADD VALUE no se usa en esta misma transacción.

-- AlterEnum
ALTER TYPE "member_status" ADD VALUE 'integration';

-- CreateTable
CREATE TABLE "api_client" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "client_id" VARCHAR(200) NOT NULL,
    "scopes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" VARCHAR(10) NOT NULL DEFAULT 'active',
    "last_used_at" TIMESTAMPTZ(6),
    "created_by" UUID NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "revoked_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

CONSTRAINT "api_client_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_subscription" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "api_client_id" UUID NOT NULL,
    "url" VARCHAR(2000) NOT NULL,
    "description" VARCHAR(300),
    "events" TEXT[],
    "secret_ciphertext" VARCHAR(500) NOT NULL,
    "secret_hint" VARCHAR(10) NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'active',
    "consecutive_failures" INTEGER NOT NULL DEFAULT 0,
    "last_delivery_at" TIMESTAMPTZ(6),
    "disabled_at" TIMESTAMPTZ(6),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

CONSTRAINT "webhook_subscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_delivery" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "event_type" VARCHAR(80) NOT NULL,
    "payload" JSONB NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(6),
    "response_status" INTEGER,
    "error" VARCHAR(500),
    "duration_ms" INTEGER,
    "delivered_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "webhook_delivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "api_client_organization_id_id_key" ON "api_client"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "api_client_organization_id_member_id_key" ON "api_client"("organization_id", "member_id");

-- CreateIndex
CREATE UNIQUE INDEX "api_client_organization_id_client_id_key" ON "api_client"("organization_id", "client_id");

-- CreateIndex
CREATE INDEX "webhook_subscription_organization_id_api_client_id_idx" ON "webhook_subscription"("organization_id", "api_client_id");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_subscription_organization_id_id_key" ON "webhook_subscription"("organization_id", "id");

-- CreateIndex
CREATE INDEX "webhook_delivery_organization_id_subscription_id_created_at_idx" ON "webhook_delivery"("organization_id", "subscription_id", "created_at");

-- CreateIndex
CREATE INDEX "webhook_delivery_organization_id_status_next_attempt_at_idx" ON "webhook_delivery"("organization_id", "status", "next_attempt_at");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_delivery_subscription_id_event_id_key" ON "webhook_delivery"("subscription_id", "event_id");

-- AddForeignKey
ALTER TABLE "api_client" ADD CONSTRAINT "api_client_organization_id_member_id_fkey" FOREIGN KEY ("organization_id", "member_id") REFERENCES "member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "webhook_subscription" ADD CONSTRAINT "webhook_subscription_organization_id_api_client_id_fkey" FOREIGN KEY ("organization_id", "api_client_id") REFERENCES "api_client"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "webhook_delivery" ADD CONSTRAINT "webhook_delivery_organization_id_subscription_id_fkey" FOREIGN KEY ("organization_id", "subscription_id") REFERENCES "webhook_subscription"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- ── Restricciones que Prisma no expresa ──────────────────────
ALTER TABLE "api_client" ADD CONSTRAINT "api_client_status_check" CHECK ("status" IN ('active', 'revoked'));
ALTER TABLE "webhook_subscription" ADD CONSTRAINT "webhook_subscription_status_check"
  CHECK ("status" IN ('active', 'paused', 'disabled'));
ALTER TABLE "webhook_delivery" ADD CONSTRAINT "webhook_delivery_status_check"
  CHECK ("status" IN ('pending', 'succeeded', 'failed'));

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['api_client', 'webhook_subscription', 'webhook_delivery']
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
