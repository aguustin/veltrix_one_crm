-- E15 · Gmail y Outlook: buzón conectado por miembro y origen de los correos sincronizados.

ALTER TYPE "email_source" ADD VALUE 'gmail';
ALTER TYPE "email_source" ADD VALUE 'outlook';

ALTER TABLE "email_message" ADD COLUMN "mailbox_connection_id" UUID;

CREATE TABLE "mailbox_connection" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "provider" VARCHAR(20) NOT NULL,
    "address" CITEXT NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'active',
    "tokens_ciphertext" TEXT NOT NULL,
    "scopes" TEXT[],
    "sync_cursor" JSONB,
    "synced_from" TIMESTAMPTZ(6) NOT NULL,
    "last_synced_at" TIMESTAMPTZ(6),
    "last_error" VARCHAR(500),
    "exclusions" TEXT[],
    "connected_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "mailbox_connection_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "mailbox_connection_organization_id_status_idx" ON "mailbox_connection"("organization_id", "status");
CREATE UNIQUE INDEX "mailbox_connection_organization_id_id_key" ON "mailbox_connection"("organization_id", "id");
CREATE UNIQUE INDEX "mailbox_connection_organization_id_member_id_key" ON "mailbox_connection"("organization_id", "member_id");

ALTER TABLE "mailbox_connection" ADD CONSTRAINT "mailbox_connection_organization_id_member_id_fkey" FOREIGN KEY ("organization_id", "member_id") REFERENCES "member"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

ALTER TABLE "mailbox_connection" ADD CONSTRAINT "mailbox_connection_provider_check" CHECK ("provider" IN ('google', 'microsoft'));
ALTER TABLE "mailbox_connection" ADD CONSTRAINT "mailbox_connection_status_check" CHECK ("status" IN ('active', 'reauth_required'));

GRANT SELECT, INSERT, UPDATE, DELETE ON "mailbox_connection" TO crm_app;
ALTER TABLE "mailbox_connection" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mailbox_connection" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mailbox_connection" TO crm_app
  USING (organization_id = (SELECT app_current_org()))
  WITH CHECK (organization_id = (SELECT app_current_org()));
