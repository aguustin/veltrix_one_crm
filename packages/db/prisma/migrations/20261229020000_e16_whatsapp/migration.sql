-- E16 · WhatsApp Business (D35): números de la organización, plantillas, conversaciones,
-- mensajes y consentimientos.

-- CreateTable
CREATE TABLE "whatsapp_number" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "phone_number_id" VARCHAR(64) NOT NULL,
    "waba_id" VARCHAR(64) NOT NULL,
    "display_phone" VARCHAR(40) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "token_ciphertext" TEXT NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'active',
    "templates_synced_at" TIMESTAMPTZ(6),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "whatsapp_number_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_template" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number_id" UUID NOT NULL,
    "name" VARCHAR(512) NOT NULL,
    "language" VARCHAR(20) NOT NULL,
    "category" VARCHAR(30) NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "body_text" TEXT NOT NULL DEFAULT '',
    "param_count" INTEGER NOT NULL DEFAULT 0,
    "synced_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "whatsapp_template_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_conversation" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number_id" UUID NOT NULL,
    "contact_phone" VARCHAR(20) NOT NULL,
    "contact_name" VARCHAR(200),
    "owner_id" UUID,
    "team_id" UUID,
    "last_message_at" TIMESTAMPTZ(6) NOT NULL,
    "last_inbound_at" TIMESTAMPTZ(6),
    "last_message_preview" VARCHAR(200) NOT NULL DEFAULT '',
    "unread_count" INTEGER NOT NULL DEFAULT 0,
    "link_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "whatsapp_conversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_conversation_link" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "party_id" UUID,
    "lead_id" UUID,
    "opportunity_id" UUID,

    CONSTRAINT "whatsapp_conversation_link_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_message" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "direction" VARCHAR(10) NOT NULL,
    "provider_message_id" VARCHAR(200),
    "type" VARCHAR(20) NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "template_name" VARCHAR(512),
    "template_language" VARCHAR(20),
    "template_params" JSONB,
    "file_id" UUID,
    "status" VARCHAR(10) NOT NULL,
    "error_detail" VARCHAR(500),
    "sent_by" UUID,
    "sent_at" TIMESTAMPTZ(6),
    "delivered_at" TIMESTAMPTZ(6),
    "read_at" TIMESTAMPTZ(6),
    "received_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "whatsapp_message_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_consent" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "phone" VARCHAR(20) NOT NULL,
    "status" VARCHAR(10) NOT NULL,
    "source" VARCHAR(20),
    "note" VARCHAR(300),
    "granted_at" TIMESTAMPTZ(6),
    "granted_by" UUID,
    "revoked_at" TIMESTAMPTZ(6),
    "revoked_by" UUID,
    "revoke_reason" VARCHAR(10),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "whatsapp_consent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_number_phone_number_id_key" ON "whatsapp_number"("phone_number_id");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_number_organization_id_id_key" ON "whatsapp_number"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_template_organization_id_id_key" ON "whatsapp_template"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_template_number_id_name_language_key" ON "whatsapp_template"("number_id", "name", "language");

-- CreateIndex
CREATE INDEX "whatsapp_conversation_organization_id_last_message_at_id_idx" ON "whatsapp_conversation"("organization_id", "last_message_at" DESC, "id");

-- CreateIndex
CREATE INDEX "whatsapp_conversation_organization_id_owner_id_last_message_idx" ON "whatsapp_conversation"("organization_id", "owner_id", "last_message_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_conversation_organization_id_id_key" ON "whatsapp_conversation"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_conversation_organization_id_number_id_contact_pho_key" ON "whatsapp_conversation"("organization_id", "number_id", "contact_phone");

-- CreateIndex
CREATE INDEX "whatsapp_conversation_link_organization_id_party_id_idx" ON "whatsapp_conversation_link"("organization_id", "party_id");

-- CreateIndex
CREATE INDEX "whatsapp_conversation_link_organization_id_lead_id_idx" ON "whatsapp_conversation_link"("organization_id", "lead_id");

-- CreateIndex
CREATE INDEX "whatsapp_conversation_link_organization_id_opportunity_id_idx" ON "whatsapp_conversation_link"("organization_id", "opportunity_id");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_conversation_link_conversation_id_party_id_key" ON "whatsapp_conversation_link"("conversation_id", "party_id");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_conversation_link_conversation_id_lead_id_key" ON "whatsapp_conversation_link"("conversation_id", "lead_id");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_conversation_link_conversation_id_opportunity_id_key" ON "whatsapp_conversation_link"("conversation_id", "opportunity_id");

-- CreateIndex
CREATE INDEX "whatsapp_message_organization_id_conversation_id_created_at_idx" ON "whatsapp_message"("organization_id", "conversation_id", "created_at");

-- CreateIndex
CREATE INDEX "whatsapp_message_organization_id_status_created_at_idx" ON "whatsapp_message"("organization_id", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_message_organization_id_id_key" ON "whatsapp_message"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_message_organization_id_provider_message_id_key" ON "whatsapp_message"("organization_id", "provider_message_id");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_consent_organization_id_id_key" ON "whatsapp_consent"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_consent_organization_id_phone_key" ON "whatsapp_consent"("organization_id", "phone");

-- AddForeignKey
ALTER TABLE "whatsapp_template" ADD CONSTRAINT "whatsapp_template_organization_id_number_id_fkey" FOREIGN KEY ("organization_id", "number_id") REFERENCES "whatsapp_number"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "whatsapp_conversation" ADD CONSTRAINT "whatsapp_conversation_organization_id_number_id_fkey" FOREIGN KEY ("organization_id", "number_id") REFERENCES "whatsapp_number"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "whatsapp_conversation_link" ADD CONSTRAINT "whatsapp_conversation_link_organization_id_conversation_id_fkey" FOREIGN KEY ("organization_id", "conversation_id") REFERENCES "whatsapp_conversation"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "whatsapp_message" ADD CONSTRAINT "whatsapp_message_organization_id_conversation_id_fkey" FOREIGN KEY ("organization_id", "conversation_id") REFERENCES "whatsapp_conversation"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- Integridad con miembros, equipos, registros y archivos.
ALTER TABLE "whatsapp_number" ADD CONSTRAINT "whatsapp_number_created_by_fkey"
  FOREIGN KEY ("organization_id", "created_by") REFERENCES "member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "whatsapp_conversation" ADD CONSTRAINT "whatsapp_conversation_owner_fkey"
  FOREIGN KEY ("organization_id", "owner_id") REFERENCES "member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "whatsapp_conversation" ADD CONSTRAINT "whatsapp_conversation_team_fkey"
  FOREIGN KEY ("organization_id", "team_id") REFERENCES "team"("organization_id", "id") ON DELETE SET NULL ("team_id") ON UPDATE RESTRICT;
ALTER TABLE "whatsapp_conversation_link" ADD CONSTRAINT "whatsapp_conversation_link_one_check"
  CHECK (num_nonnulls("party_id", "lead_id", "opportunity_id") = 1);
ALTER TABLE "whatsapp_conversation_link" ADD CONSTRAINT "whatsapp_conversation_link_party_fkey"
  FOREIGN KEY ("organization_id", "party_id") REFERENCES "party"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "whatsapp_conversation_link" ADD CONSTRAINT "whatsapp_conversation_link_lead_fkey"
  FOREIGN KEY ("organization_id", "lead_id") REFERENCES "lead"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "whatsapp_conversation_link" ADD CONSTRAINT "whatsapp_conversation_link_opportunity_fkey"
  FOREIGN KEY ("organization_id", "opportunity_id") REFERENCES "opportunity"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "whatsapp_message" ADD CONSTRAINT "whatsapp_message_file_fkey"
  FOREIGN KEY ("organization_id", "file_id") REFERENCES "file"("organization_id", "id") ON DELETE SET NULL ("file_id") ON UPDATE RESTRICT;
ALTER TABLE "whatsapp_message" ADD CONSTRAINT "whatsapp_message_sent_by_fkey"
  FOREIGN KEY ("organization_id", "sent_by") REFERENCES "member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "whatsapp_number" ADD CONSTRAINT "whatsapp_number_status_check" CHECK ("status" IN ('active', 'disabled'));
ALTER TABLE "whatsapp_message" ADD CONSTRAINT "whatsapp_message_direction_check" CHECK ("direction" IN ('outbound', 'inbound'));
ALTER TABLE "whatsapp_message" ADD CONSTRAINT "whatsapp_message_status_check"
  CHECK ("status" IN ('queued', 'sent', 'delivered', 'read', 'failed', 'received'));
ALTER TABLE "whatsapp_consent" ADD CONSTRAINT "whatsapp_consent_status_check" CHECK ("status" IN ('granted', 'revoked'));

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['whatsapp_number', 'whatsapp_template', 'whatsapp_conversation',
                           'whatsapp_conversation_link', 'whatsapp_message', 'whatsapp_consent']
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

-- Los webhooks de Meta no traen organización: se resuelve por el phone_number_id del número.
GRANT SELECT ON "whatsapp_number" TO crm_system;
CREATE POLICY system_access ON "whatsapp_number" FOR SELECT TO crm_system USING (true);

CREATE OR REPLACE FUNCTION app_resolve_whatsapp_number(p_phone_number_id text)
  RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT n.organization_id FROM whatsapp_number n
    JOIN organization_ref o ON o.id = n.organization_id AND o.status = 'active'
   WHERE n.phone_number_id = p_phone_number_id
   LIMIT 1
$$;
ALTER FUNCTION app_resolve_whatsapp_number(text) OWNER TO crm_system;
REVOKE ALL ON FUNCTION app_resolve_whatsapp_number(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_resolve_whatsapp_number(text) TO crm_app;
