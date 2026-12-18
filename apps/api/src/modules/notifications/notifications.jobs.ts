import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { DomainEventType } from '@crm/contracts';
import type { Clock } from '@crm/shared';
import type { Job } from 'bullmq';
import { CLOCK } from '../../core/clock/clock';
import { ENV } from '../../core/config/config.module';
import type { Env } from '../../core/config/env';
import { requestContext } from '../../core/context/request-context';
import type { Tx } from '../../core/db/prisma.service';
import { SystemDb } from '../../core/db/system-db';
import { TenantDb } from '../../core/db/tenant-db';
import { MAIL, type MailProvider } from '../../core/mail/mail';
import { ConsumerRegistry } from '../../core/outbox/consumer-registry';
import { JobRegistry } from '../../core/queue/job-registry';
import { QueueService } from '../../core/queue/queue.service';
import { QueueName } from '../../core/queue/queues';
import { Scheduler } from '../../core/queue/scheduler';
import { LookupsService } from '../customization/lookups.service';
import { PreferencesService } from '../settings/preferences.service';
import { notificationEmail } from './email-template';
import { EMAIL_JOB, Notifier, type EmailJob } from './notifier';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Retención de la bandeja (D12). */
const READ_RETENTION_DAYS = 90;
const UNREAD_RETENTION_DAYS = 180;
/** Un envío que quedó a medias no se repite: se da por fallido. */
const STALLED_MS = 10 * 60 * 1000;
const PENDING_MS = 2 * 60 * 1000;

const PENDING_JOB = 'notifications.pending';
const RETENTION_JOB = 'notifications.retention';
const RETENTION_ORG_JOB = 'notifications.retention-org';

/** Avisos de asignación de registros, correos y retención de la bandeja. */
@Injectable()
export class NotificationsJobs implements OnModuleInit {
  private readonly logger = new Logger(NotificationsJobs.name);

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly systemDb: SystemDb,
    private readonly notifier: Notifier,
    private readonly lookups: LookupsService,
    private readonly preferences: PreferencesService,
    private readonly consumers: ConsumerRegistry,
    private readonly jobs: JobRegistry,
    private readonly queues: QueueService,
    private readonly scheduler: Scheduler,
    @Inject(MAIL) private readonly mail: MailProvider,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onModuleInit(): void {
    this.consumers.register({
      name: 'notifications.record-assigned',
      eventTypes: [DomainEventType.partyCreated, DomainEventType.partyOwnerChanged],
      handle: async (event, tx) => {
        const change = (event.payload as { ownerId?: { to?: string } }).ownerId;
        if (event.eventType === DomainEventType.partyOwnerChanged && !change) return;
        const party = await tx.party.findFirst({
          where: { id: event.entityId, deletedAt: null },
          select: { ownerId: true },
        });
        if (!party || party.ownerId === event.actorId) return;
        // Si volvió a cambiar de manos, avisa el evento más reciente.
        if (change && change.to !== party.ownerId) return;
        const actors = await this.lookups.memberRefs(tx, [event.actorId]);
        await this.notifier.notify(tx, {
          type: 'record_assigned',
          titleKey: 'record_assigned',
          recipientId: party.ownerId,
          params: { actor: actors.get(event.actorId ?? '')?.name ?? null },
          partyId: event.entityId,
          dedupeKey: `event:${event.id}`,
          groupKey: 'record_assigned',
        });
      },
    });

    this.consumers.register({
      name: 'notifications.lead-assigned',
      eventTypes: [DomainEventType.leadCreated, DomainEventType.leadOwnerChanged],
      handle: async (event, tx) => {
        const change = (event.payload as { ownerId?: { to?: string } | string }).ownerId;
        const to = typeof change === 'object' ? change.to : undefined;
        if (event.eventType === DomainEventType.leadOwnerChanged && !to) return;
        const lead = await tx.lead.findFirst({
          where: { id: event.entityId, deletedAt: null },
          select: { ownerId: true },
        });
        if (!lead || lead.ownerId === event.actorId) return;
        if (to && to !== lead.ownerId) return;
        const actors = await this.lookups.memberRefs(tx, [event.actorId]);
        await this.notifier.notify(tx, {
          type: 'record_assigned',
          titleKey: 'record_assigned',
          recipientId: lead.ownerId,
          params: { actor: actors.get(event.actorId ?? '')?.name ?? null },
          leadId: event.entityId,
          dedupeKey: `event:${event.id}`,
          groupKey: 'record_assigned',
        });
      },
    });

    this.consumers.register({
      name: 'notifications.opportunity-assigned',
      eventTypes: [DomainEventType.opportunityCreated, DomainEventType.opportunityOwnerChanged],
      handle: async (event, tx) => {
        const change = (event.payload as { ownerId?: { to?: string } | string }).ownerId;
        const to = typeof change === 'object' ? change.to : undefined;
        if (event.eventType === DomainEventType.opportunityOwnerChanged && !to) return;
        const opportunity = await tx.opportunity.findFirst({
          where: { id: event.entityId, deletedAt: null },
          select: { ownerId: true },
        });
        if (!opportunity || opportunity.ownerId === event.actorId) return;
        if (to && to !== opportunity.ownerId) return;
        const actors = await this.lookups.memberRefs(tx, [event.actorId]);
        await this.notifier.notify(tx, {
          type: 'record_assigned',
          titleKey: 'record_assigned',
          recipientId: opportunity.ownerId,
          params: { actor: actors.get(event.actorId ?? '')?.name ?? null },
          opportunityId: event.entityId,
          dedupeKey: `event:${event.id}`,
          groupKey: 'record_assigned',
        });
      },
    });

    // K12: la detección diaria emite el evento; avisa a quien la tiene a cargo.
    this.consumers.register({
      name: 'notifications.opportunity-stalled',
      eventTypes: [DomainEventType.opportunityStalled],
      handle: async (event, tx) => {
        const opportunity = await tx.opportunity.findFirst({
          where: { id: event.entityId, deletedAt: null, status: 'open', isStalled: true },
          select: { ownerId: true, stalledSince: true },
        });
        if (!opportunity?.stalledSince) return;
        await this.notifier.notify(tx, {
          type: 'opportunity_stalled',
          titleKey: 'opportunity_stalled',
          recipientId: opportunity.ownerId,
          opportunityId: event.entityId,
          dedupeKey: `stalled:${event.entityId}:${opportunity.stalledSince.toISOString()}`,
          groupKey: 'opportunity_stalled',
        });
      },
    });

    // Cierres del equipo para sus supervisores (desactivado por omisión).
    this.consumers.register({
      name: 'notifications.team-opportunity-closed',
      eventTypes: [DomainEventType.opportunityWon, DomainEventType.opportunityLost],
      handle: async (event, tx) => {
        const { ownerId } = event.payload as { ownerId: string };
        const won = event.eventType === DomainEventType.opportunityWon;
        const supervisors = (await this.notifier.supervisorsOf(tx, [ownerId])).get(ownerId) ?? [];
        if (supervisors.length === 0) return;
        const names = await this.lookups.memberRefs(tx, [ownerId]);
        for (const recipientId of supervisors) {
          if (recipientId === event.actorId) continue;
          await this.notifier.notify(tx, {
            type: 'team_opportunity_closed',
            titleKey: won ? 'team_opportunity_won' : 'team_opportunity_lost',
            recipientId,
            params: { owner: names.get(ownerId)?.name ?? '' },
            opportunityId: event.entityId,
            dedupeKey: `event:${event.id}`,
          });
        }
      },
    });

    this.jobs.register(QueueName.email, EMAIL_JOB, (job) => this.deliver(job));
    this.scheduler.register({
      id: 'notifications-pending',
      queue: QueueName.scheduled,
      jobName: PENDING_JOB,
      everyMs: 60_000,
    });
    this.jobs.register(QueueName.scheduled, PENDING_JOB, () => this.resumePending());

    this.scheduler.register({
      id: 'notifications-retention',
      queue: QueueName.maintenance,
      jobName: RETENTION_JOB,
      everyMs: DAY_MS,
    });
    this.jobs.register(QueueName.maintenance, RETENTION_JOB, async () => {
      const orgs = (await this.systemDb.listOrganizations()).filter((o) => o.status === 'active');
      await this.queues
        .get(QueueName.maintenance)
        .addBulk(orgs.map((o) => ({ name: RETENTION_ORG_JOB, data: { organizationId: o.id } })));
    });
    this.jobs.register(QueueName.maintenance, RETENTION_ORG_JOB, (job) =>
      this.expire((job.data as { organizationId: string }).organizationId),
    );
  }

  // ── Correo ───────────────────────────────────────────────────
  /**
   * El envío se reclama antes de hablar con el servidor: si el proceso se interrumpe justo después
   * de enviar, el correo no se repite. Sólo se reintenta cuando el servidor lo rechazó.
   */
  private deliver(job: Job): Promise<string> {
    const { organizationId, deliveryId: id } = job.data as EmailJob;
    return requestContext.run(
      { requestId: `job:${job.id}`, actorType: 'system', organizationId },
      async () => {
        const message = await this.tenantDb.run((tx) => this.claim(tx, id));
        if (!message) return 'skipped';
        try {
          await this.mail.send({ id, ...message });
        } catch (error) {
          const last = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
          await this.setStatus(id, {
            status: last ? 'failed' : 'pending',
            error: String(error instanceof Error ? error.message : error).slice(0, 500),
          });
          throw error;
        }
        await this.setStatus(id, { status: 'sent', sentAt: this.clock.now(), error: null });
        return 'sent';
      },
    );
  }

  private setStatus(
    id: string,
    data: { status: 'sent' | 'failed' | 'pending'; sentAt?: Date; error: string | null },
  ) {
    return this.tenantDb.run((tx) => tx.notificationDelivery.update({ where: { id }, data }));
  }

  private async claim(tx: Tx, id: string) {
    const { count } = await tx.notificationDelivery.updateMany({
      where: { id, status: 'pending' },
      data: { status: 'sending' },
    });
    if (count === 0) return null;
    const { notification: n } = await tx.notificationDelivery.findFirstOrThrow({
      where: { id },
      include: { notification: { include: { recipient: true } } },
    });
    // El acceso y el interés pueden haber cambiado desde que se generó.
    const ctx = await this.notifier.contextOf(tx, n.recipientId);
    const subject = ctx && (await this.notifier.subjects(tx, ctx, [n])).get(n.id);
    if (!subject || n.readAt) {
      await tx.notificationDelivery.update({ where: { id }, data: { status: 'skipped' } });
      return null;
    }
    const { locale, timezone } = await this.preferences.effective(tx, n.recipientId);
    return {
      to: n.recipient.email,
      ...notificationEmail({
        titleKey: n.titleKey,
        count: n.groupCount,
        params: n.params as Record<string, string | null>,
        subject,
        locale,
        timeZone: timezone,
        baseUrl: this.env.WEB_BASE_URL,
      }),
    };
  }

  /** Retoma los envíos que no llegaron a la cola y cierra los que quedaron a medias. */
  private async resumePending(): Promise<void> {
    const now = this.clock.now();
    const before = (ms: number) => ({ lt: new Date(now.getTime() - ms) });
    for (const organizationId of await this.systemDb.organizationsWithDueWork('deliveries', now)) {
      const pending = await this.tenantDb.run(
        async (tx) => {
          await tx.notificationDelivery.updateMany({
            where: { status: 'sending', createdAt: before(STALLED_MS) },
            data: { status: 'failed', error: 'interrupted' },
          });
          return tx.notificationDelivery.findMany({
            where: { status: 'pending', createdAt: before(PENDING_MS) },
            select: { id: true },
            take: 500,
          });
        },
        { organizationId },
      );
      for (const { id } of pending) {
        await this.notifier.enqueueEmail({ organizationId, deliveryId: id });
      }
    }
  }

  async expire(organizationId: string): Promise<number> {
    const before = (days: number) => new Date(this.clock.now().getTime() - days * DAY_MS);
    const { count } = await this.tenantDb.run(
      (tx) =>
        tx.notification.deleteMany({
          where: {
            OR: [
              { readAt: { not: null }, createdAt: { lt: before(READ_RETENTION_DAYS) } },
              { createdAt: { lt: before(UNREAD_RETENTION_DAYS) } },
            ],
          },
        }),
      { organizationId, timeoutMs: 60_000 },
    );
    if (count > 0) this.logger.log({ organizationId, count }, 'Notificaciones vencidas eliminadas');
    return count;
  }
}
