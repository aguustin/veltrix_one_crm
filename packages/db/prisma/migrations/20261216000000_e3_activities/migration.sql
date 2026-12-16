-- CreateEnum
CREATE TYPE "activity_type" AS ENUM ('call', 'meeting', 'email', 'task');

-- CreateEnum
CREATE TYPE "activity_status" AS ENUM ('planned', 'completed', 'cancelled');

-- CreateEnum
CREATE TYPE "activity_priority" AS ENUM ('low', 'normal', 'high');

-- CreateEnum
CREATE TYPE "activity_direction" AS ENUM ('inbound', 'outbound');

-- CreateEnum
CREATE TYPE "activity_source" AS ENUM ('manual', 'automation', 'import', 'sync', 'system');

-- CreateEnum
CREATE TYPE "participant_response" AS ENUM ('pending', 'accepted', 'declined');

-- CreateEnum
CREATE TYPE "reminder_status" AS ENUM ('pending', 'sent', 'cancelled');

-- CreateEnum
CREATE TYPE "delivery_status" AS ENUM ('pending', 'sending', 'sent', 'skipped', 'failed');

-- CreateTable
CREATE TABLE "activity" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "type" "activity_type" NOT NULL,
    "category_id" UUID,
    "subject" VARCHAR(300) NOT NULL,
    "description" JSONB,
    "status" "activity_status" NOT NULL DEFAULT 'planned',
    "priority" "activity_priority" NOT NULL DEFAULT 'normal',
    "due_at" TIMESTAMPTZ(6),
    "original_due_at" TIMESTAMPTZ(6),
    "start_at" TIMESTAMPTZ(6),
    "end_at" TIMESTAMPTZ(6),
    "all_day" BOOLEAN NOT NULL DEFAULT false,
    "timezone" VARCHAR(64) NOT NULL,
    "duration_minutes" INTEGER,
    "direction" "activity_direction",
    "outcome_id" UUID,
    "location" VARCHAR(500),
    "owner_id" UUID NOT NULL,
    "assigned_by" UUID,
    "team_id" UUID,
    "completed_at" TIMESTAMPTZ(6),
    "completed_by" UUID,
    "recurrence_id" UUID,
    "recurrence_date" DATE,
    "is_recurrence_exception" BOOLEAN NOT NULL DEFAULT false,
    "source" "activity_source" NOT NULL DEFAULT 'manual',
    "custom_fields" JSONB NOT NULL DEFAULT '{}',
    "overdue_notified_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,
    "deleted_at" TIMESTAMPTZ(6),
    "deleted_by" UUID,

    CONSTRAINT "activity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "activity_link" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "activity_id" UUID NOT NULL,
    "party_id" UUID NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "activity_link_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "activity_participant" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "activity_id" UUID NOT NULL,
    "member_id" UUID,
    "person_id" UUID,
    "email" CITEXT,
    "response" "participant_response",

    CONSTRAINT "activity_participant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "activity_recurrence" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "rrule" VARCHAR(300) NOT NULL,
    "dtstart" TIMESTAMPTZ(6) NOT NULL,
    "until" DATE,
    "count" INTEGER,
    "timezone" VARCHAR(64) NOT NULL,
    "template" JSONB NOT NULL,
    "generated_until" DATE NOT NULL,
    "ended_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "activity_recurrence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reminder" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "activity_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "minutes_before" INTEGER NOT NULL,
    "remind_at" TIMESTAMPTZ(6) NOT NULL,
    "status" "reminder_status" NOT NULL DEFAULT 'pending',
    "sent_at" TIMESTAMPTZ(6),

    CONSTRAINT "reminder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "activity_template" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "type" "activity_type" NOT NULL,
    "category_id" UUID,
    "subject" VARCHAR(300) NOT NULL,
    "description" JSONB,
    "duration_minutes" INTEGER,
    "priority" "activity_priority" NOT NULL DEFAULT 'normal',
    "default_due_offset_days" INTEGER,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "activity_template_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "recipient_id" UUID NOT NULL,
    "type" VARCHAR(40) NOT NULL,
    "title_key" VARCHAR(60) NOT NULL,
    "params" JSONB NOT NULL DEFAULT '{}',
    "party_id" UUID,
    "activity_id" UUID,
    "dedupe_key" VARCHAR(200) NOT NULL,
    "group_key" VARCHAR(200),
    "group_count" INTEGER NOT NULL DEFAULT 1,
    "parent_id" UUID,
    "read_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_delivery" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "notification_id" UUID NOT NULL,
    "channel" VARCHAR(20) NOT NULL,
    "status" "delivery_status" NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "sent_at" TIMESTAMPTZ(6),
    "error" VARCHAR(500),

    CONSTRAINT "notification_delivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_preference" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "member_id" UUID,
    "notification_type" VARCHAR(40) NOT NULL,
    "channel" VARCHAR(20) NOT NULL,
    "frequency" VARCHAR(20) NOT NULL,

    CONSTRAINT "notification_preference_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "activity_organization_id_owner_id_status_due_at_idx" ON "activity"("organization_id", "owner_id", "status", "due_at");

-- CreateIndex
CREATE INDEX "activity_organization_id_status_due_at_idx" ON "activity"("organization_id", "status", "due_at");

-- CreateIndex
CREATE INDEX "activity_organization_id_start_at_idx" ON "activity"("organization_id", "start_at");

-- CreateIndex
CREATE INDEX "activity_organization_id_completed_at_idx" ON "activity"("organization_id", "completed_at" DESC);

-- CreateIndex
CREATE INDEX "activity_organization_id_deleted_at_idx" ON "activity"("organization_id", "deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "activity_organization_id_id_key" ON "activity"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "activity_recurrence_id_recurrence_date_key" ON "activity"("recurrence_id", "recurrence_date");

-- CreateIndex
CREATE INDEX "activity_link_organization_id_party_id_idx" ON "activity_link"("organization_id", "party_id");

-- CreateIndex
CREATE UNIQUE INDEX "activity_link_activity_id_party_id_key" ON "activity_link"("activity_id", "party_id");

-- CreateIndex
CREATE INDEX "activity_participant_organization_id_member_id_idx" ON "activity_participant"("organization_id", "member_id");

-- CreateIndex
CREATE INDEX "activity_participant_organization_id_person_id_idx" ON "activity_participant"("organization_id", "person_id");

-- CreateIndex
CREATE UNIQUE INDEX "activity_participant_activity_id_member_id_key" ON "activity_participant"("activity_id", "member_id");

-- CreateIndex
CREATE UNIQUE INDEX "activity_participant_activity_id_person_id_key" ON "activity_participant"("activity_id", "person_id");

-- CreateIndex
CREATE UNIQUE INDEX "activity_participant_activity_id_email_key" ON "activity_participant"("activity_id", "email");

-- CreateIndex
CREATE INDEX "activity_recurrence_organization_id_generated_until_idx" ON "activity_recurrence"("organization_id", "generated_until");

-- CreateIndex
CREATE UNIQUE INDEX "activity_recurrence_organization_id_id_key" ON "activity_recurrence"("organization_id", "id");

-- CreateIndex
CREATE INDEX "reminder_organization_id_status_remind_at_idx" ON "reminder"("organization_id", "status", "remind_at");

-- CreateIndex
CREATE UNIQUE INDEX "reminder_activity_id_member_id_minutes_before_key" ON "reminder"("activity_id", "member_id", "minutes_before");

-- CreateIndex
CREATE UNIQUE INDEX "activity_template_organization_id_id_key" ON "activity_template"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "activity_template_organization_id_name_key" ON "activity_template"("organization_id", "name");

-- CreateIndex
CREATE INDEX "notification_organization_id_recipient_id_read_at_created_a_idx" ON "notification"("organization_id", "recipient_id", "read_at", "created_at" DESC);

-- CreateIndex
CREATE INDEX "notification_organization_id_recipient_id_group_key_idx" ON "notification"("organization_id", "recipient_id", "group_key");

-- CreateIndex
CREATE INDEX "notification_organization_id_parent_id_idx" ON "notification"("organization_id", "parent_id");

-- CreateIndex
CREATE INDEX "notification_organization_id_party_id_idx" ON "notification"("organization_id", "party_id");

-- CreateIndex
CREATE INDEX "notification_organization_id_activity_id_idx" ON "notification"("organization_id", "activity_id");

-- CreateIndex
CREATE INDEX "notification_organization_id_created_at_idx" ON "notification"("organization_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "notification_organization_id_id_key" ON "notification"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "notification_organization_id_recipient_id_dedupe_key_key" ON "notification"("organization_id", "recipient_id", "dedupe_key");

-- CreateIndex
CREATE INDEX "notification_delivery_organization_id_status_created_at_idx" ON "notification_delivery"("organization_id", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "notification_delivery_notification_id_channel_key" ON "notification_delivery"("notification_id", "channel");

-- CreateIndex
CREATE INDEX "notification_preference_organization_id_member_id_idx" ON "notification_preference"("organization_id", "member_id");

-- AddForeignKey
ALTER TABLE "activity" ADD CONSTRAINT "activity_organization_id_owner_id_fkey" FOREIGN KEY ("organization_id", "owner_id") REFERENCES "member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "activity" ADD CONSTRAINT "activity_organization_id_team_id_fkey" FOREIGN KEY ("organization_id", "team_id") REFERENCES "team"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "activity" ADD CONSTRAINT "activity_organization_id_category_id_fkey" FOREIGN KEY ("organization_id", "category_id") REFERENCES "list_value"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "activity" ADD CONSTRAINT "activity_organization_id_outcome_id_fkey" FOREIGN KEY ("organization_id", "outcome_id") REFERENCES "list_value"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "activity" ADD CONSTRAINT "activity_organization_id_recurrence_id_fkey" FOREIGN KEY ("organization_id", "recurrence_id") REFERENCES "activity_recurrence"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "activity_link" ADD CONSTRAINT "activity_link_organization_id_activity_id_fkey" FOREIGN KEY ("organization_id", "activity_id") REFERENCES "activity"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "activity_link" ADD CONSTRAINT "activity_link_organization_id_party_id_fkey" FOREIGN KEY ("organization_id", "party_id") REFERENCES "party"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "activity_participant" ADD CONSTRAINT "activity_participant_organization_id_activity_id_fkey" FOREIGN KEY ("organization_id", "activity_id") REFERENCES "activity"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "activity_participant" ADD CONSTRAINT "activity_participant_organization_id_member_id_fkey" FOREIGN KEY ("organization_id", "member_id") REFERENCES "member"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "activity_participant" ADD CONSTRAINT "activity_participant_organization_id_person_id_fkey" FOREIGN KEY ("organization_id", "person_id") REFERENCES "person"("organization_id", "party_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "reminder" ADD CONSTRAINT "reminder_organization_id_activity_id_fkey" FOREIGN KEY ("organization_id", "activity_id") REFERENCES "activity"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "reminder" ADD CONSTRAINT "reminder_organization_id_member_id_fkey" FOREIGN KEY ("organization_id", "member_id") REFERENCES "member"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "activity_template" ADD CONSTRAINT "activity_template_organization_id_category_id_fkey" FOREIGN KEY ("organization_id", "category_id") REFERENCES "list_value"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "notification" ADD CONSTRAINT "notification_organization_id_recipient_id_fkey" FOREIGN KEY ("organization_id", "recipient_id") REFERENCES "member"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "notification" ADD CONSTRAINT "notification_organization_id_party_id_fkey" FOREIGN KEY ("organization_id", "party_id") REFERENCES "party"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "notification" ADD CONSTRAINT "notification_organization_id_activity_id_fkey" FOREIGN KEY ("organization_id", "activity_id") REFERENCES "activity"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "notification" ADD CONSTRAINT "notification_organization_id_parent_id_fkey" FOREIGN KEY ("organization_id", "parent_id") REFERENCES "notification"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "notification_delivery" ADD CONSTRAINT "notification_delivery_organization_id_notification_id_fkey" FOREIGN KEY ("organization_id", "notification_id") REFERENCES "notification"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "notification_preference" ADD CONSTRAINT "notification_preference_organization_id_member_id_fkey" FOREIGN KEY ("organization_id", "member_id") REFERENCES "member"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;


-- ── Reglas que Prisma no expresa ───────────────────────────────
ALTER TABLE "activity" ADD CONSTRAINT "activity_completed_at" CHECK (("status" = 'completed') = ("completed_at" IS NOT NULL));
-- Sólo una tarea puede quedar pendiente sin fecha; una reunión tiene siempre inicio y fin.
ALTER TABLE "activity" ADD CONSTRAINT "activity_planned_has_due" CHECK ("status" <> 'planned' OR "type" = 'task' OR "due_at" IS NOT NULL);
ALTER TABLE "activity" ADD CONSTRAINT "activity_meeting_has_period" CHECK ("type" <> 'meeting' OR ("start_at" IS NOT NULL AND "end_at" IS NOT NULL));
ALTER TABLE "activity" ADD CONSTRAINT "activity_period_ordered" CHECK ("end_at" IS NULL OR "start_at" IS NULL OR "end_at" >= "start_at");
CREATE UNIQUE INDEX "activity_link_one_primary" ON "activity_link"("activity_id") WHERE "is_primary";
ALTER TABLE "activity_participant" ADD CONSTRAINT "activity_participant_one_kind"
  CHECK (num_nonnulls("member_id", "person_id", "email") = 1);
ALTER TABLE "activity_recurrence" ADD CONSTRAINT "activity_recurrence_one_end" CHECK (num_nonnulls("until", "count") <= 1);

-- Una sola preferencia por tipo y canal, para cada usuario y como valor de la organización.
CREATE UNIQUE INDEX "notification_preference_member" ON "notification_preference"("member_id", "notification_type", "channel")
  WHERE "member_id" IS NOT NULL;
CREATE UNIQUE INDEX "notification_preference_default" ON "notification_preference"("organization_id", "notification_type", "channel")
  WHERE "member_id" IS NULL;

-- ── Aislamiento por organización ───────────────────────────────
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'activity', 'activity_link', 'activity_participant', 'activity_recurrence', 'reminder',
    'activity_template', 'notification', 'notification_delivery', 'notification_preference'
  ] LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO crm_app '
      'USING (organization_id = (SELECT app_current_org())) '
      'WITH CHECK (organization_id = (SELECT app_current_org()))', t);
  END LOOP;
  -- Lectura para app_organizations_with_due_work().
  FOREACH t IN ARRAY ARRAY['activity', 'reminder', 'notification_delivery'] LOOP
    EXECUTE format('GRANT SELECT ON %I TO crm_system', t);
    EXECUTE format('CREATE POLICY system_access ON %I FOR SELECT TO crm_system USING (true)', t);
  END LOOP;
END
$$;

-- Qué organizaciones tienen recordatorios por enviar o actividades recién vencidas. Evita abrir una
-- transacción por organización cada minuto. Sólo devuelve identificadores.
CREATE INDEX "reminder_due" ON "reminder"("remind_at") WHERE "status" = 'pending';
CREATE INDEX "activity_overdue_unnotified" ON "activity"("due_at")
  WHERE "status" = 'planned' AND "deleted_at" IS NULL AND "overdue_notified_at" IS NULL;
CREATE INDEX "notification_delivery_pending" ON "notification_delivery"("created_at")
  WHERE "status" IN ('pending', 'sending');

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
  ) x JOIN organization_ref o ON o.id = x.organization_id AND o.status = 'active'
$$;
ALTER FUNCTION app_organizations_with_due_work(text, timestamptz) OWNER TO crm_system;
REVOKE ALL ON FUNCTION app_organizations_with_due_work(text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_organizations_with_due_work(text, timestamptz) TO crm_app;
