-- E10: centro de comunicación (docs/implementacion.md §E10). Hilos y mensajes de correo registrados,
-- vínculos con registros, adjuntos, seguimiento opcional (D15), plantillas y direcciones de recepción
-- (D30). El remitente es el del CRM con el nombre del usuario (D29).

CREATE TYPE "email_direction" AS ENUM ('outbound', 'inbound');
CREATE TYPE "email_status" AS ENUM ('scheduled', 'queued', 'sent', 'bounced', 'failed', 'received');
CREATE TYPE "email_source" AS ENUM ('crm', 'reply_tracking', 'bcc_dropbox');
CREATE TYPE "inbound_purpose" AS ENUM ('bcc_dropbox', 'reply_tracking');

ALTER TABLE "org_settings" ADD COLUMN "email_tracking_enabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "user_preference" ADD COLUMN "email_signature" JSONB;

CREATE TABLE "email_thread" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "subject" VARCHAR(300) NOT NULL,
    "owner_id" UUID NOT NULL,
    "team_id" UUID,
    "last_message_at" TIMESTAMPTZ(6) NOT NULL,
    "message_count" INTEGER NOT NULL DEFAULT 0,
    "has_outbound" BOOLEAN NOT NULL DEFAULT false,
    "has_inbound" BOOLEAN NOT NULL DEFAULT false,
    "link_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "email_thread_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "email_thread_organization_id_id_key" ON "email_thread"("organization_id", "id");
CREATE INDEX "email_thread_organization_id_last_message_at_id_idx"
  ON "email_thread"("organization_id", "last_message_at" DESC, "id");
CREATE INDEX "email_thread_organization_id_owner_id_last_message_at_idx"
  ON "email_thread"("organization_id", "owner_id", "last_message_at" DESC);
CREATE INDEX "email_thread_subject_trgm" ON "email_thread" USING gin ("subject" gin_trgm_ops);
ALTER TABLE "email_thread" ADD CONSTRAINT "email_thread_owner_fkey"
  FOREIGN KEY ("organization_id", "owner_id") REFERENCES "member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "email_thread" ADD CONSTRAINT "email_thread_team_fkey"
  FOREIGN KEY ("organization_id", "team_id") REFERENCES "team"("organization_id", "id") ON DELETE SET NULL ("team_id") ON UPDATE RESTRICT;

CREATE TABLE "email_thread_link" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "thread_id" UUID NOT NULL,
    "party_id" UUID,
    "lead_id" UUID,
    "opportunity_id" UUID,

    CONSTRAINT "email_thread_link_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "email_thread_link_one_check"
      CHECK (num_nonnulls("party_id", "lead_id", "opportunity_id") = 1)
);
CREATE UNIQUE INDEX "email_thread_link_thread_id_party_id_key" ON "email_thread_link"("thread_id", "party_id");
CREATE UNIQUE INDEX "email_thread_link_thread_id_lead_id_key" ON "email_thread_link"("thread_id", "lead_id");
CREATE UNIQUE INDEX "email_thread_link_thread_id_opportunity_id_key" ON "email_thread_link"("thread_id", "opportunity_id");
CREATE INDEX "email_thread_link_organization_id_party_id_idx" ON "email_thread_link"("organization_id", "party_id");
CREATE INDEX "email_thread_link_organization_id_lead_id_idx" ON "email_thread_link"("organization_id", "lead_id");
CREATE INDEX "email_thread_link_organization_id_opportunity_id_idx" ON "email_thread_link"("organization_id", "opportunity_id");
ALTER TABLE "email_thread_link" ADD CONSTRAINT "email_thread_link_thread_fkey"
  FOREIGN KEY ("organization_id", "thread_id") REFERENCES "email_thread"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "email_thread_link" ADD CONSTRAINT "email_thread_link_party_fkey"
  FOREIGN KEY ("organization_id", "party_id") REFERENCES "party"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "email_thread_link" ADD CONSTRAINT "email_thread_link_lead_fkey"
  FOREIGN KEY ("organization_id", "lead_id") REFERENCES "lead"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "email_thread_link" ADD CONSTRAINT "email_thread_link_opportunity_fkey"
  FOREIGN KEY ("organization_id", "opportunity_id") REFERENCES "opportunity"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

CREATE TABLE "email_template" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "name_key" VARCHAR(120) NOT NULL,
    "category" VARCHAR(60),
    "locale" VARCHAR(20) NOT NULL,
    "subject" VARCHAR(300) NOT NULL,
    "body" JSONB NOT NULL,
    "visibility" "view_visibility" NOT NULL,
    "owner_id" UUID NOT NULL,
    "team_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "email_template_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "email_template_team_check" CHECK (("visibility" = 'team') = ("team_id" IS NOT NULL))
);
CREATE UNIQUE INDEX "email_template_organization_id_id_key" ON "email_template"("organization_id", "id");
CREATE INDEX "email_template_organization_id_visibility_name_key_idx" ON "email_template"("organization_id", "visibility", "name_key");
CREATE INDEX "email_template_organization_id_owner_id_idx" ON "email_template"("organization_id", "owner_id");
ALTER TABLE "email_template" ADD CONSTRAINT "email_template_owner_fkey"
  FOREIGN KEY ("organization_id", "owner_id") REFERENCES "member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "email_template" ADD CONSTRAINT "email_template_team_fkey"
  FOREIGN KEY ("organization_id", "team_id") REFERENCES "team"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

CREATE TABLE "email_message" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "thread_id" UUID NOT NULL,
    "direction" "email_direction" NOT NULL,
    "message_id_header" VARCHAR(500) NOT NULL,
    "in_reply_to" VARCHAR(500),
    "from_address" CITEXT NOT NULL,
    "from_name" VARCHAR(300),
    "to" JSONB NOT NULL DEFAULT '[]',
    "cc" JSONB NOT NULL DEFAULT '[]',
    "bcc" JSONB NOT NULL DEFAULT '[]',
    "subject" VARCHAR(300) NOT NULL,
    "body_doc" JSONB,
    "body_html" TEXT,
    "body_text" TEXT NOT NULL DEFAULT '',
    "status" "email_status" NOT NULL,
    "error_detail" VARCHAR(1000),
    "scheduled_at" TIMESTAMPTZ(6),
    "sent_at" TIMESTAMPTZ(6),
    "received_at" TIMESTAMPTZ(6),
    "sent_by" UUID,
    "provider_message_id" VARCHAR(500),
    "template_id" UUID,
    "proposal_id" UUID,
    "proposal_version_id" UUID,
    "tracking_enabled" BOOLEAN NOT NULL DEFAULT false,
    "open_count" INTEGER NOT NULL DEFAULT 0,
    "first_opened_at" TIMESTAMPTZ(6),
    "click_count" INTEGER NOT NULL DEFAULT 0,
    "follow_up_at" TIMESTAMPTZ(6),
    "send_lease_until" TIMESTAMPTZ(6),
    "source" "email_source" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_message_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "email_message_direction_check" CHECK (
      ("direction" = 'inbound') = ("status" = 'received')
    ),
    CONSTRAINT "email_message_scheduled_check" CHECK ("status" <> 'scheduled' OR "scheduled_at" IS NOT NULL),
    CONSTRAINT "email_message_crm_check" CHECK ("source" <> 'crm' OR "sent_by" IS NOT NULL)
);
CREATE UNIQUE INDEX "email_message_organization_id_id_key" ON "email_message"("organization_id", "id");
CREATE UNIQUE INDEX "email_message_organization_id_message_id_header_key" ON "email_message"("organization_id", "message_id_header");
CREATE INDEX "email_message_organization_id_thread_id_created_at_idx" ON "email_message"("organization_id", "thread_id", "created_at");
CREATE INDEX "email_message_organization_id_status_scheduled_at_idx" ON "email_message"("organization_id", "status", "scheduled_at");
-- Envíos pendientes y seguimientos por vencer (app_organizations_with_due_work).
CREATE INDEX "email_message_pending" ON "email_message"("created_at") WHERE "status" IN ('scheduled', 'queued');
CREATE INDEX "email_message_follow_up" ON "email_message"("follow_up_at") WHERE "follow_up_at" IS NOT NULL;
ALTER TABLE "email_message" ADD CONSTRAINT "email_message_thread_fkey"
  FOREIGN KEY ("organization_id", "thread_id") REFERENCES "email_thread"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "email_message" ADD CONSTRAINT "email_message_sent_by_fkey"
  FOREIGN KEY ("organization_id", "sent_by") REFERENCES "member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "email_message" ADD CONSTRAINT "email_message_template_fkey"
  FOREIGN KEY ("organization_id", "template_id") REFERENCES "email_template"("organization_id", "id") ON DELETE SET NULL ("template_id") ON UPDATE RESTRICT;
ALTER TABLE "email_message" ADD CONSTRAINT "email_message_proposal_fkey"
  FOREIGN KEY ("organization_id", "proposal_id") REFERENCES "proposal"("organization_id", "id") ON DELETE SET NULL ("proposal_id") ON UPDATE RESTRICT;
ALTER TABLE "email_message" ADD CONSTRAINT "email_message_proposal_version_fkey"
  FOREIGN KEY ("organization_id", "proposal_version_id") REFERENCES "proposal_version"("organization_id", "id") ON DELETE SET NULL ("proposal_version_id") ON UPDATE RESTRICT;

CREATE TABLE "email_attachment" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "message_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,

    CONSTRAINT "email_attachment_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "email_attachment_message_id_file_id_key" ON "email_attachment"("message_id", "file_id");
CREATE INDEX "email_attachment_organization_id_file_id_idx" ON "email_attachment"("organization_id", "file_id");
ALTER TABLE "email_attachment" ADD CONSTRAINT "email_attachment_message_fkey"
  FOREIGN KEY ("organization_id", "message_id") REFERENCES "email_message"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "email_attachment" ADD CONSTRAINT "email_attachment_file_fkey"
  FOREIGN KEY ("organization_id", "file_id") REFERENCES "file"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

CREATE TABLE "email_tracking_event" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "message_id" UUID NOT NULL,
    "type" VARCHAR(10) NOT NULL,
    "url" VARCHAR(2000),
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "email_tracking_event_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "email_tracking_event_type_check" CHECK ("type" IN ('open', 'click'))
);
CREATE INDEX "email_tracking_event_organization_id_message_id_occurred_at_idx"
  ON "email_tracking_event"("organization_id", "message_id", "occurred_at");
ALTER TABLE "email_tracking_event" ADD CONSTRAINT "email_tracking_event_message_fkey"
  FOREIGN KEY ("organization_id", "message_id") REFERENCES "email_message"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

CREATE TABLE "inbound_address" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "token" VARCHAR(40) NOT NULL,
    "purpose" "inbound_purpose" NOT NULL,
    "member_id" UUID,
    "thread_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inbound_address_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "inbound_address_purpose_check" CHECK (
      ("purpose" = 'bcc_dropbox' AND "member_id" IS NOT NULL AND "thread_id" IS NULL) OR
      ("purpose" = 'reply_tracking' AND "thread_id" IS NOT NULL AND "member_id" IS NULL)
    )
);
CREATE UNIQUE INDEX "inbound_address_token_key" ON "inbound_address"("token");
CREATE UNIQUE INDEX "inbound_address_organization_id_member_id_purpose_key"
  ON "inbound_address"("organization_id", "member_id", "purpose");
CREATE UNIQUE INDEX "inbound_address_organization_id_thread_id_key" ON "inbound_address"("organization_id", "thread_id");
ALTER TABLE "inbound_address" ADD CONSTRAINT "inbound_address_member_fkey"
  FOREIGN KEY ("organization_id", "member_id") REFERENCES "member"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "inbound_address" ADD CONSTRAINT "inbound_address_thread_fkey"
  FOREIGN KEY ("organization_id", "thread_id") REFERENCES "email_thread"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- La actividad que registra cada correo en las fichas.
ALTER TABLE "activity" ADD COLUMN "email_message_id" UUID;
ALTER TABLE "activity" ADD CONSTRAINT "activity_email_message_fkey"
  FOREIGN KEY ("organization_id", "email_message_id") REFERENCES "email_message"("organization_id", "id")
  ON DELETE SET NULL ("email_message_id") ON UPDATE RESTRICT;
CREATE UNIQUE INDEX "activity_email_message_id_key" ON "activity"("email_message_id")
  WHERE "email_message_id" IS NOT NULL;

ALTER TABLE "notification" ADD COLUMN "email_thread_id" UUID;
ALTER TABLE "notification" ADD CONSTRAINT "notification_email_thread_fkey"
  FOREIGN KEY ("organization_id", "email_thread_id") REFERENCES "email_thread"("organization_id", "id")
  ON DELETE CASCADE ON UPDATE RESTRICT;
CREATE INDEX "notification_organization_id_email_thread_id_idx" ON "notification"("organization_id", "email_thread_id")
  WHERE "email_thread_id" IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['email_thread', 'email_thread_link', 'email_template', 'email_message',
                           'email_attachment', 'email_tracking_event', 'inbound_address']
  LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO crm_app
         USING (organization_id = (SELECT app_current_org()))
         WITH CHECK (organization_id = (SELECT app_current_org()))', t);
  END LOOP;
  -- Lectura para app_resolve_mail_org() y app_organizations_with_email_work().
  FOREACH t IN ARRAY ARRAY['email_message', 'inbound_address'] LOOP
    EXECUTE format('GRANT SELECT ON %I TO crm_system', t);
    EXECUTE format('CREATE POLICY system_access ON %I FOR SELECT TO crm_system USING (true)', t);
  END LOOP;
END $$;

-- Lo que llega de afuera (correo recibido, aperturas, clics) no trae organización: se resuelve por
-- el token de la dirección o por el id del mensaje. Sólo devuelve el identificador.
CREATE OR REPLACE FUNCTION app_resolve_mail_org(p_token text, p_message_id uuid)
  RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT x.organization_id FROM (
    SELECT a.organization_id FROM inbound_address a WHERE p_token IS NOT NULL AND a.token = p_token
    UNION ALL
    SELECT m.organization_id FROM email_message m WHERE p_message_id IS NOT NULL AND m.id = p_message_id
  ) x JOIN organization_ref o ON o.id = x.organization_id AND o.status = 'active'
  LIMIT 1
$$;
ALTER FUNCTION app_resolve_mail_org(text, uuid) OWNER TO crm_system;
REVOKE ALL ON FUNCTION app_resolve_mail_org(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_resolve_mail_org(text, uuid) TO crm_app;

-- Organizaciones con envíos pendientes (programados ya vencidos o encolados hace más de 2 minutos)
-- o con seguimientos por vencer. Igual que app_organizations_with_due_work: sólo identificadores.
CREATE OR REPLACE FUNCTION app_organizations_with_email_work(p_kind text, p_now timestamptz)
  RETURNS TABLE (organization_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT DISTINCT m.organization_id FROM email_message m
    JOIN organization_ref o ON o.id = m.organization_id AND o.status = 'active'
   WHERE (p_kind = 'sends' AND m.status IN ('scheduled', 'queued')
          AND COALESCE(m.scheduled_at, m.created_at) < p_now - interval '2 minutes')
      OR (p_kind = 'follow_ups' AND m.follow_up_at <= p_now)
$$;
ALTER FUNCTION app_organizations_with_email_work(text, timestamptz) OWNER TO crm_system;
REVOKE ALL ON FUNCTION app_organizations_with_email_work(text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_organizations_with_email_work(text, timestamptz) TO crm_app;
