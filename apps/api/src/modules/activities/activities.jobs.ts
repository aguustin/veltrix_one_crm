import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { DomainEventType } from '@crm/contracts';
import { localDate, type Clock } from '@crm/shared';
import type { Job } from 'bullmq';
import { CLOCK } from '../../core/clock/clock';
import { ENV } from '../../core/config/config.module';
import type { Env } from '../../core/config/env';
import { requestContext } from '../../core/context/request-context';
import { onCommit, type Tx } from '../../core/db/prisma.service';
import { SystemDb } from '../../core/db/system-db';
import { TenantDb } from '../../core/db/tenant-db';
import { ConsumerRegistry } from '../../core/outbox/consumer-registry';
import { Outbox } from '../../core/outbox/outbox';
import { JobRegistry } from '../../core/queue/job-registry';
import { QueueService } from '../../core/queue/queue.service';
import { QueueName } from '../../core/queue/queues';
import { Scheduler } from '../../core/queue/scheduler';
import { Realtime } from '../../core/realtime/realtime';
import { LookupsService } from '../customization/lookups.service';
import { Notifier } from '../notifications/notifier';
import { ActivityReader } from './activity-reader';
import { ActivitySeries } from './activity-series';

const DAY_MS = 24 * 60 * 60 * 1000;
const BATCH = 200;
/** Con recordatorios a la hora en punto, el peor desvío es este intervalo. */
const REMINDERS_EVERY_MS = 20_000;
const OVERDUE_EVERY_MS = 60_000;
/** Un recordatorio que no pudo salir a tiempo deja de servir. */
const REMINDER_MAX_DELAY_MS = 12 * 60 * 60 * 1000;
/** No se avisa de lo que venció hace mucho (p. ej. tras una interrupción larga). */
const OVERDUE_MAX_AGE_MS = 7 * DAY_MS;

const REMINDERS_JOB = 'activities.reminders';
const OVERDUE_JOB = 'activities.overdue';
const DAILY_JOB = 'activities.daily';
const DAILY_ORG_JOB = 'activities.daily-org';

/** Recordatorios, vencimientos, repeticiones, avisos de asignación y papelera. */
@Injectable()
export class ActivitiesJobs implements OnModuleInit {
  private readonly logger = new Logger(ActivitiesJobs.name);

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly systemDb: SystemDb,
    private readonly notifier: Notifier,
    private readonly reader: ActivityReader,
    private readonly series: ActivitySeries,
    private readonly lookups: LookupsService,
    private readonly outbox: Outbox,
    private readonly realtime: Realtime,
    private readonly consumers: ConsumerRegistry,
    private readonly jobs: JobRegistry,
    private readonly queues: QueueService,
    private readonly scheduler: Scheduler,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onModuleInit(): void {
    this.notifier.registerActivities((tx, ctx, ids) => this.reader.subjects(tx, ctx, ids));
    this.registerConsumers();

    const scheduled: [string, string, number, () => Promise<unknown>][] = [
      ['activities-reminders', REMINDERS_JOB, REMINDERS_EVERY_MS, () => this.reminders()],
      ['activities-overdue', OVERDUE_JOB, OVERDUE_EVERY_MS, () => this.overdue()],
    ];
    for (const [id, jobName, everyMs, run] of scheduled) {
      this.scheduler.register({ id, queue: QueueName.scheduled, jobName, everyMs });
      this.jobs.register(QueueName.scheduled, jobName, run);
    }
    this.scheduler.register({
      id: 'activities-daily',
      queue: QueueName.maintenance,
      jobName: DAILY_JOB,
      everyMs: DAY_MS,
    });
    this.jobs.register(QueueName.maintenance, DAILY_JOB, async () => {
      const orgs = (await this.systemDb.listOrganizations()).filter((o) => o.status === 'active');
      await this.queues
        .get(QueueName.maintenance)
        .addBulk(orgs.map((o) => ({ name: DAILY_ORG_JOB, data: { organizationId: o.id } })));
    });
    this.jobs.register(QueueName.maintenance, DAILY_ORG_JOB, (job: Job) =>
      this.daily((job.data as { organizationId: string }).organizationId),
    );
  }

  private registerConsumers(): void {
    this.consumers.register({
      name: 'activities.notify-assignment',
      eventTypes: [DomainEventType.activityAssigned],
      handle: async (event, tx) => {
        const { to } = event.payload as { to?: string };
        const activity = await tx.activity.findFirst({
          where: { id: event.entityId, deletedAt: null, status: 'planned' },
          select: { ownerId: true },
        });
        // Si volvió a reasignarse, avisa el evento más reciente.
        if (!activity || activity.ownerId !== to || to === event.actorId) return;
        await this.notifier.notify(tx, {
          type: 'activity_assigned',
          titleKey: 'activity_assigned',
          recipientId: to,
          params: { actor: await this.nameOf(tx, event.actorId) },
          activityId: event.entityId,
          dedupeKey: `event:${event.id}`,
          groupKey: 'activity_assigned',
        });
      },
    });
    this.consumers.register({
      name: 'activities.notify-participants',
      eventTypes: [DomainEventType.activityCreated, DomainEventType.activityUpdated],
      handle: async (event, tx) => {
        const { participants = [] } = event.payload as { participants?: string[] };
        const activity = await tx.activity.findFirst({
          where: { id: event.entityId, deletedAt: null, status: 'planned' },
          select: { ownerId: true },
        });
        if (!activity) return;
        const actor = await this.nameOf(tx, event.actorId);
        for (const memberId of participants) {
          if (memberId === event.actorId || memberId === activity.ownerId) continue;
          await this.notifier.notify(tx, {
            type: 'activity_assigned',
            titleKey: 'activity_participant',
            recipientId: memberId,
            params: { actor },
            activityId: event.entityId,
            dedupeKey: `participant:${event.entityId}`,
          });
        }
      },
    });
  }

  // ── Recordatorios ────────────────────────────────────────────
  async reminders(): Promise<number> {
    const now = this.clock.now();
    let sent = 0;
    for (const organizationId of await this.systemDb.organizationsWithDueWork('reminders', now)) {
      sent += await this.forOrg(organizationId, (tx) => this.remind(tx, now));
    }
    return sent;
  }

  /** El recordatorio se marca enviado en la misma transacción que crea la notificación. */
  private async remind(tx: Tx, now: Date): Promise<number> {
    const due = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM reminder WHERE status = 'pending' AND remind_at <= ${now}
       ORDER BY remind_at LIMIT ${BATCH}::int FOR UPDATE SKIP LOCKED`;
    const rows = await tx.reminder.findMany({
      where: { id: { in: due.map((r) => r.id) } },
      include: { activity: { select: { status: true, deletedAt: true } } },
    });
    let sent = 0;
    for (const r of rows) {
      const useful =
        r.activity.status === 'planned' &&
        !r.activity.deletedAt &&
        now.getTime() - r.remindAt.getTime() < REMINDER_MAX_DELAY_MS;
      await tx.reminder.update({
        where: { id: r.id },
        data: useful ? { status: 'sent', sentAt: now } : { status: 'cancelled' },
      });
      if (!useful) continue;
      const notified = await this.notifier.notify(tx, {
        type: 'activity_reminder',
        titleKey: 'activity_reminder',
        recipientId: r.memberId,
        activityId: r.activityId,
        dedupeKey: `reminder:${r.activityId}:${r.remindAt.toISOString()}`,
      });
      if (notified) sent++;
    }
    return sent;
  }

  // ── Vencimientos ─────────────────────────────────────────────
  async overdue(): Promise<number> {
    const now = this.clock.now();
    let count = 0;
    for (const organizationId of await this.systemDb.organizationsWithDueWork('overdue', now)) {
      count += await this.forOrg(organizationId, (tx) => this.markOverdue(tx, now));
    }
    return count;
  }

  private async markOverdue(tx: Tx, now: Date): Promise<number> {
    const due = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM activity
       WHERE status = 'planned' AND deleted_at IS NULL AND overdue_notified_at IS NULL
         AND due_at < ${now}
       ORDER BY due_at LIMIT ${BATCH}::int FOR UPDATE SKIP LOCKED`;
    const rows = await tx.activity.findMany({ where: { id: { in: due.map((a) => a.id) } } });
    const owners = [...new Set(rows.map((a) => a.ownerId))];
    const supervisors = await this.supervisorsOf(tx, owners);
    const names = await this.lookups.memberRefs(tx, owners);
    for (const a of rows) {
      await tx.activity.update({ where: { id: a.id }, data: { overdueNotifiedAt: now } });
      await this.outbox.record(tx, {
        eventType: DomainEventType.activityOverdue,
        entityType: 'activity',
        entityId: a.id,
        payload: { ownerId: a.ownerId, type: a.type },
      });
      const dueAt = a.dueAt as Date;
      if (now.getTime() - dueAt.getTime() > OVERDUE_MAX_AGE_MS) continue;
      const base = {
        activityId: a.id,
        dedupeKey: `overdue:${a.id}:${dueAt.toISOString()}`,
      };
      const group = localDate(now, a.timezone);
      await this.notifier.notify(tx, {
        ...base,
        type: 'activity_overdue',
        titleKey: 'activity_overdue',
        recipientId: a.ownerId,
        groupKey: `activity_overdue:${group}`,
      });
      for (const memberId of supervisors.get(a.ownerId) ?? []) {
        await this.notifier.notify(tx, {
          ...base,
          type: 'team_activity_overdue',
          titleKey: 'team_activity_overdue',
          recipientId: memberId,
          params: { owner: names.get(a.ownerId)?.name ?? '' },
          groupKey: `team_activity_overdue:${group}`,
        });
      }
    }
    for (const memberId of owners) {
      const { organizationId } = requestContext.require();
      onCommit(() =>
        this.realtime.publish({
          organizationId: organizationId as string,
          memberId,
          signal: 'activities',
        }),
      );
    }
    return rows.length;
  }

  private async supervisorsOf(tx: Tx, owners: string[]): Promise<Map<string, string[]>> {
    const rows = await tx.$queryRaw<{ ownerId: string; memberId: string }[]>`
      SELECT DISTINCT m.member_id AS "ownerId", s.member_id AS "memberId"
        FROM team_membership m
        JOIN team_membership s ON s.team_id = m.team_id AND s.team_role = 'supervisor'
        JOIN team t ON t.id = m.team_id AND t.is_active
       WHERE m.member_id = ANY(${owners}::uuid[]) AND s.member_id <> m.member_id`;
    const out = new Map<string, string[]>();
    for (const r of rows) out.set(r.ownerId, [...(out.get(r.ownerId) ?? []), r.memberId]);
    return out;
  }

  // ── Diaria ───────────────────────────────────────────────────
  async daily(organizationId: string): Promise<{ created: number; purged: number }> {
    let created = 0;
    for (;;) {
      const batch = await this.forOrg(organizationId, (tx) => this.series.extend(tx));
      created += batch.created;
      if (batch.series === 0) break;
    }
    const before = new Date(this.clock.now().getTime() - this.env.TRASH_RETENTION_DAYS * DAY_MS);
    const purged = await this.forOrg(organizationId, async (tx) => {
      const { count } = await tx.activity.deleteMany({ where: { deletedAt: { lt: before } } });
      await tx.activityRecurrence.deleteMany({
        where: { endedAt: { lt: before }, activities: { none: {} } },
      });
      return count;
    });
    const result = { created, purged };
    this.logger.log({ organizationId, ...result }, 'Mantenimiento diario de actividades');
    return result;
  }

  private forOrg<T>(organizationId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return requestContext.run(
      { requestId: 'job:activities', actorType: 'system', organizationId },
      () => this.tenantDb.run(fn, { organizationId, timeoutMs: 60_000 }),
    );
  }

  private async nameOf(tx: Tx, id: string | null): Promise<string | null> {
    return (await this.lookups.memberRefs(tx, [id])).get(id ?? '')?.name ?? null;
  }
}
