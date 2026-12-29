-- E13: comentarios, menciones, push, resúmenes, posponer, política de tasas, cambio de moneda base,
-- plantillas bilingües, formato regional y umbrales de actividad sospechosa.

-- AlterTable
ALTER TABLE "org_settings" ADD COLUMN     "base_currency_changed_at" TIMESTAMPTZ(6),
ADD COLUMN     "fx_closed_policy" VARCHAR(10) NOT NULL DEFAULT 'close',
ADD COLUMN     "fx_missing_policy" VARCHAR(10) NOT NULL DEFAULT 'previous',
ADD COLUMN     "rate_sync_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "rate_synced_at" TIMESTAMPTZ(6),
ADD COLUMN     "security_alerts" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "user_preference" ADD COLUMN     "daily_digest_on" DATE,
ADD COLUMN     "digest_hour" SMALLINT NOT NULL DEFAULT 8,
ADD COLUMN     "digest_weekday" SMALLINT NOT NULL DEFAULT 1,
ADD COLUMN     "format_locale" VARCHAR(20),
ADD COLUMN     "quiet_end" SMALLINT,
ADD COLUMN     "quiet_start" SMALLINT,
ADD COLUMN     "weekly_digest_on" DATE;

-- AlterTable
ALTER TABLE "activity_template" ADD COLUMN     "translations" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "notification" ADD COLUMN     "digest" VARCHAR(10),
ADD COLUMN     "digested_at" TIMESTAMPTZ(6),
ADD COLUMN     "snoozed_until" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "email_template" ADD COLUMN     "variants" JSONB NOT NULL DEFAULT '{}';

-- CreateTable
CREATE TABLE "comment" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "party_id" UUID,
    "lead_id" UUID,
    "opportunity_id" UUID,
    "proposal_id" UUID,
    "activity_id" UUID,
    "service_id" UUID,
    "parent_id" UUID,
    "body" JSONB NOT NULL,
    "body_text" TEXT NOT NULL,
    "author_id" UUID NOT NULL,
    "edited_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(6),
    "deleted_by" UUID,

    CONSTRAINT "comment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mention" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "source_type" VARCHAR(20) NOT NULL,
    "source_id" UUID NOT NULL,
    "mentioned_member_id" UUID NOT NULL,
    "notified_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mention_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "push_subscription" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "endpoint" VARCHAR(1000) NOT NULL,
    "keys" JSONB NOT NULL,
    "user_agent" VARCHAR(300),
    "last_used_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "push_subscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "base_currency_change" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "from_currency" CHAR(3) NOT NULL,
    "to_currency" CHAR(3) NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'pending',
    "requested_by" UUID NOT NULL,
    "requested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),
    "error" VARCHAR(500),
    "counts" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "base_currency_change_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "comment_organization_id_party_id_created_at_idx" ON "comment"("organization_id", "party_id", "created_at");

-- CreateIndex
CREATE INDEX "comment_organization_id_lead_id_created_at_idx" ON "comment"("organization_id", "lead_id", "created_at");

-- CreateIndex
CREATE INDEX "comment_organization_id_opportunity_id_created_at_idx" ON "comment"("organization_id", "opportunity_id", "created_at");

-- CreateIndex
CREATE INDEX "comment_organization_id_proposal_id_created_at_idx" ON "comment"("organization_id", "proposal_id", "created_at");

-- CreateIndex
CREATE INDEX "comment_organization_id_activity_id_created_at_idx" ON "comment"("organization_id", "activity_id", "created_at");

-- CreateIndex
CREATE INDEX "comment_organization_id_service_id_created_at_idx" ON "comment"("organization_id", "service_id", "created_at");

-- CreateIndex
CREATE INDEX "comment_organization_id_parent_id_idx" ON "comment"("organization_id", "parent_id");

-- CreateIndex
CREATE UNIQUE INDEX "comment_organization_id_id_key" ON "comment"("organization_id", "id");

-- CreateIndex
CREATE INDEX "mention_organization_id_mentioned_member_id_idx" ON "mention"("organization_id", "mentioned_member_id");

-- CreateIndex
CREATE UNIQUE INDEX "mention_source_type_source_id_mentioned_member_id_key" ON "mention"("source_type", "source_id", "mentioned_member_id");

-- CreateIndex
CREATE INDEX "push_subscription_organization_id_member_id_idx" ON "push_subscription"("organization_id", "member_id");

-- CreateIndex
CREATE UNIQUE INDEX "push_subscription_organization_id_endpoint_key" ON "push_subscription"("organization_id", "endpoint");

-- CreateIndex
CREATE INDEX "base_currency_change_organization_id_requested_at_idx" ON "base_currency_change"("organization_id", "requested_at");

-- CreateIndex
CREATE INDEX "notification_organization_id_recipient_id_digest_digested_a_idx" ON "notification"("organization_id", "recipient_id", "digest", "digested_at");

-- CreateIndex
CREATE INDEX "notification_organization_id_snoozed_until_idx" ON "notification"("organization_id", "snoozed_until");

-- AddForeignKey
ALTER TABLE "comment" ADD CONSTRAINT "comment_organization_id_author_id_fkey" FOREIGN KEY ("organization_id", "author_id") REFERENCES "member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "comment" ADD CONSTRAINT "comment_organization_id_party_id_fkey" FOREIGN KEY ("organization_id", "party_id") REFERENCES "party"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "comment" ADD CONSTRAINT "comment_organization_id_lead_id_fkey" FOREIGN KEY ("organization_id", "lead_id") REFERENCES "lead"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "comment" ADD CONSTRAINT "comment_organization_id_opportunity_id_fkey" FOREIGN KEY ("organization_id", "opportunity_id") REFERENCES "opportunity"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "comment" ADD CONSTRAINT "comment_organization_id_proposal_id_fkey" FOREIGN KEY ("organization_id", "proposal_id") REFERENCES "proposal"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "comment" ADD CONSTRAINT "comment_organization_id_activity_id_fkey" FOREIGN KEY ("organization_id", "activity_id") REFERENCES "activity"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "comment" ADD CONSTRAINT "comment_organization_id_service_id_fkey" FOREIGN KEY ("organization_id", "service_id") REFERENCES "contracted_service"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "comment" ADD CONSTRAINT "comment_organization_id_parent_id_fkey" FOREIGN KEY ("organization_id", "parent_id") REFERENCES "comment"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "mention" ADD CONSTRAINT "mention_organization_id_mentioned_member_id_fkey" FOREIGN KEY ("organization_id", "mentioned_member_id") REFERENCES "member"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "push_subscription" ADD CONSTRAINT "push_subscription_organization_id_member_id_fkey" FOREIGN KEY ("organization_id", "member_id") REFERENCES "member"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;


ALTER TABLE "notification_delivery" ADD COLUMN "not_before" TIMESTAMPTZ(6);

-- Trabajo pendiente entre organizaciones: los envíos respetan el horario silencioso, y se suman las
-- notificaciones pospuestas que vencen y las que esperan un resumen.
CREATE OR REPLACE FUNCTION app_organizations_with_due_work(p_kind text, p_now timestamptz)
  RETURNS TABLE (organization_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT DISTINCT x.organization_id FROM (
    SELECT r.organization_id FROM reminder r
     WHERE p_kind = 'reminders' AND r.status = 'pending' AND r.remind_at <= p_now
    UNION ALL
    SELECT a.organization_id FROM activity a
     WHERE p_kind = 'overdue' AND a.status = 'planned' AND a.deleted_at IS NULL
       AND a.overdue_notified_at IS NULL AND a.due_at < p_now
    UNION ALL
    SELECT d.organization_id FROM notification_delivery d
     WHERE p_kind = 'deliveries' AND d.status IN ('pending', 'sending')
       AND d.created_at < p_now - interval '2 minutes'
       AND (d.not_before IS NULL OR d.not_before < p_now - interval '2 minutes')
    UNION ALL
    SELECT n.organization_id FROM notification n
     WHERE p_kind = 'snoozes' AND n.snoozed_until IS NOT NULL AND n.snoozed_until <= p_now
    UNION ALL
    SELECT n.organization_id FROM notification n
     WHERE p_kind = 'digests' AND n.digest IS NOT NULL AND n.digested_at IS NULL
  ) x JOIN organization_ref o ON o.id = x.organization_id AND o.status = 'active'
$$;
ALTER FUNCTION app_organizations_with_due_work(text, timestamptz) OWNER TO crm_system;
REVOKE ALL ON FUNCTION app_organizations_with_due_work(text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_organizations_with_due_work(text, timestamptz) TO crm_app;

-- ── Restricciones que Prisma no expresa ──────────────────────
ALTER TABLE "comment" ADD CONSTRAINT "comment_target_check"
  CHECK (num_nonnulls("party_id", "lead_id", "opportunity_id", "proposal_id", "activity_id", "service_id") = 1);
ALTER TABLE "comment" ADD CONSTRAINT "comment_parent_check" CHECK ("parent_id" IS NULL OR "parent_id" <> "id");
ALTER TABLE "mention" ADD CONSTRAINT "mention_source_check"
  CHECK ("source_type" IN ('note', 'comment', 'activity'));
ALTER TABLE "org_settings" ADD CONSTRAINT "org_settings_fx_policy_check"
  CHECK ("fx_closed_policy" IN ('close', 'current') AND "fx_missing_policy" IN ('previous', 'none'));
ALTER TABLE "user_preference" ADD CONSTRAINT "user_preference_digest_check"
  CHECK ("digest_hour" BETWEEN 0 AND 23 AND "digest_weekday" BETWEEN 1 AND 7);
ALTER TABLE "user_preference" ADD CONSTRAINT "user_preference_quiet_check"
  CHECK ((("quiet_start" IS NULL) = ("quiet_end" IS NULL))
     AND ("quiet_start" IS NULL OR ("quiet_start" BETWEEN 0 AND 1439 AND "quiet_end" BETWEEN 0 AND 1439
          AND "quiet_start" <> "quiet_end")));
ALTER TABLE "notification" ADD CONSTRAINT "notification_digest_check"
  CHECK ("digest" IS NULL OR "digest" IN ('daily', 'weekly'));
ALTER TABLE "base_currency_change" ADD CONSTRAINT "base_currency_change_status_check"
  CHECK ("status" IN ('pending', 'running', 'done', 'failed') AND "from_currency" <> "to_currency");
-- Un solo cambio de moneda base en curso por organización.
CREATE UNIQUE INDEX "base_currency_change_active_key" ON "base_currency_change"("organization_id")
  WHERE "status" IN ('pending', 'running');

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['comment', 'mention', 'push_subscription', 'base_currency_change']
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
