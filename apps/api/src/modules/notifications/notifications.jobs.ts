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
import { Realtime } from '../../core/realtime/realtime';
import { localDate, localTime } from '@crm/shared';
import { digestEmail, notificationEmail } from './email-template';
import { EMAIL_JOB, Notifier, PUSH_JOB, type EmailJob } from './notifier';
import { PushSender, type PushTarget } from './push';
import { isoWeekday, quietUntil } from './schedule';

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
const DIGEST_JOB = 'notifications.digest';
/** Avisos por resumen; el resto se cuenta al final. */
const DIGEST_ITEMS = 50;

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
    private readonly push: PushSender,
    private readonly realtime: Realtime,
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
    this.jobs.register(QueueName.email, PUSH_JOB, (job) => this.deliverPush(job));
    // E13: cada 15 minutos se envían los resúmenes de quienes llegaron a su hora local.
    this.scheduler.register({
      id: 'notifications-digest',
      queue: QueueName.scheduled,
      jobName: DIGEST_JOB,
      everyMs: 15 * 60_000,
    });
    this.jobs.register(QueueName.scheduled, DIGEST_JOB, () => this.digests());
    this.scheduler.register({
      id: 'notifications-pending',
      queue: QueueName.scheduled,
      jobName: PENDING_JOB,
      everyMs: 60_000,
    });
    this.jobs.register(QueueName.scheduled, PENDING_JOB, async () => {
      await this.resumePending();
      await this.wakeSnoozed();
    });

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

  /** E13: Web Push a cada navegador suscrito. No se reintenta: el aviso sigue en la bandeja. */
  private deliverPush(job: Job): Promise<string> {
    const { organizationId, deliveryId: id } = job.data as EmailJob;
    return requestContext.run(
      { requestId: `job:${job.id}`, actorType: 'system', organizationId },
      async () => {
        const claimed = await this.tenantDb.run(async (tx) => {
          const message = await this.claim(tx, id, 'push');
          if (!message) return null;
          const subscriptions = await tx.pushSubscription.findMany({
            where: { memberId: message.recipientId },
            select: { id: true, endpoint: true, keys: true },
          });
          return { message, subscriptions };
        });
        if (!claimed) return 'skipped';
        const { message, subscriptions } = claimed;
        const gone: string[] = [];
        const used: string[] = [];
        for (const sub of subscriptions) {
          const result = await this.push.send(
            { endpoint: sub.endpoint, keys: sub.keys as PushTarget['keys'] },
            {
              title: message.title,
              body: message.details.join(' · '),
              url: message.url,
              tag: message.tag,
            },
          );
          if (result === 'gone') gone.push(sub.id);
          if (result === 'sent') used.push(sub.id);
        }
        await this.tenantDb.run(async (tx) => {
          if (gone.length > 0)
            await tx.pushSubscription.deleteMany({ where: { id: { in: gone } } });
          if (used.length > 0) {
            await tx.pushSubscription.updateMany({
              where: { id: { in: used } },
              data: { lastUsedAt: this.clock.now() },
            });
          }
          await tx.notificationDelivery.update({
            where: { id },
            data:
              used.length > 0
                ? { status: 'sent', sentAt: this.clock.now(), error: null }
                : { status: 'failed', error: gone.length > 0 ? 'unsubscribed' : 'rejected' },
          });
        });
        return used.length > 0 ? 'sent' : 'failed';
      },
    );
  }

  private async claim(
    tx: Tx,
    id: string,
  ): Promise<{ to: string; subject: string; text: string; html: string } | null>;
  private async claim(
    tx: Tx,
    id: string,
    channel: 'push',
  ): Promise<{
    recipientId: string;
    title: string;
    details: string[];
    url: string;
    tag: string;
  } | null>;
  private async claim(tx: Tx, id: string, channel: 'email' | 'push' = 'email') {
    const { count } = await tx.notificationDelivery.updateMany({
      where: { id, status: 'pending', channel },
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
    const {
      title,
      details,
      url,
      subject: emailSubject,
      text,
      html,
    } = notificationEmail({
      titleKey: n.titleKey,
      count: n.groupCount,
      params: n.params as Record<string, string | null>,
      subject,
      locale,
      timeZone: timezone,
      baseUrl: this.env.WEB_BASE_URL,
    });
    if (channel === 'push') {
      return { recipientId: n.recipientId, title, details, url, tag: n.id };
    }
    return { to: n.recipient.email, subject: emailSubject, text, html };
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
            where: {
              status: 'pending',
              createdAt: before(PENDING_MS),
              // Lo que espera al fin del horario silencioso ya tiene su envío demorado en la cola.
              OR: [{ notBefore: null }, { notBefore: before(PENDING_MS) }],
            },
            select: { id: true, channel: true },
            take: 500,
          });
        },
        { organizationId },
      );
      for (const { id, channel } of pending) {
        await this.notifier.enqueueDelivery(channel, { organizationId, deliveryId: id });
      }
    }
  }

  /** E13: los avisos pospuestos vuelven arriba de la bandeja, como nuevos. */
  private async wakeSnoozed(): Promise<void> {
    const now = this.clock.now();
    for (const organizationId of await this.systemDb.organizationsWithDueWork('snoozes', now)) {
      const recipients = await this.tenantDb.run(
        async (tx) => {
          const due = await tx.notification.findMany({
            where: { snoozedUntil: { lte: now } },
            select: { id: true, recipientId: true },
            take: 1000,
          });
          await tx.notification.updateMany({
            where: { id: { in: due.map((n) => n.id) } },
            data: { snoozedUntil: null, readAt: null, createdAt: now },
          });
          return [...new Set(due.map((n) => n.recipientId))];
        },
        { organizationId },
      );
      for (const memberId of recipients) {
        await this.realtime.publish({ organizationId, memberId, signal: 'notifications' });
      }
    }
  }

  // ── Resúmenes (E13) ──────────────────────────────────────────
  /**
   * Cada persona recibe su resumen cuando su hora local llega a la elegida (fuera del horario
   * silencioso); el semanal, además, el día elegido. La fecha local del último envío evita repetirlo:
   * se marca antes de enviar y se revierte si el servidor lo rechaza.
   */
  async digests(): Promise<void> {
    const now = this.clock.now();
    for (const organizationId of await this.systemDb.organizationsWithDueWork('digests', now)) {
      await requestContext.run(
        { requestId: `digest:${organizationId}`, actorType: 'system', organizationId },
        async () => {
          const pending = await this.tenantDb.run(
            (tx) =>
              tx.notification.groupBy({
                by: ['recipientId', 'digest'],
                where: { digest: { not: null }, digestedAt: null, createdAt: { lte: now } },
              }),
            { organizationId },
          );
          for (const { recipientId, digest } of pending) {
            if (digest !== 'daily' && digest !== 'weekly') continue;
            try {
              await this.sendDigest(organizationId, recipientId, digest, now);
            } catch (error) {
              this.logger.warn(
                { organizationId, recipientId, error: String(error) },
                'resumen no enviado',
              );
            }
          }
        },
      );
    }
  }

  private async sendDigest(
    organizationId: string,
    recipientId: string,
    period: 'daily' | 'weekly',
    now: Date,
  ): Promise<void> {
    const field = period === 'daily' ? 'dailyDigestOn' : 'weeklyDigestOn';
    const claimed = await this.tenantDb.run(
      async (tx) => {
        const { locale, timezone } = await this.preferences.effective(tx, recipientId);
        const pref = await tx.userPreference.findUnique({ where: { memberId: recipientId } });
        const day = localDate(now, timezone);
        const hour = Number(localTime(now, timezone).slice(0, 2));
        if (hour < (pref?.digestHour ?? 8)) return null;
        if (period === 'weekly' && isoWeekday(day) !== (pref?.digestWeekday ?? 1)) return null;
        if (quietUntil(now, timezone, pref?.quietStart ?? null, pref?.quietEnd ?? null))
          return null;
        const last = pref?.[field];
        if (last && last.toISOString().slice(0, 10) === day) return null;
        const previous = last ?? null;
        const date = new Date(`${day}T00:00:00Z`);
        await tx.userPreference.upsert({
          where: { memberId: recipientId },
          create: { memberId: recipientId, organizationId, [field]: date },
          update: { [field]: date },
        });

        const rows = await tx.notification.findMany({
          where: { recipientId, digest: period, digestedAt: null, createdAt: { lte: now } },
          orderBy: { createdAt: 'desc' },
          include: { recipient: true },
        });
        await tx.notification.updateMany({
          where: { id: { in: rows.map((r) => r.id) } },
          data: { digestedAt: now },
        });
        const ctx = await this.notifier.contextOf(tx, recipientId);
        // Lo leído o lo que ya no puede ver no se repite en el resumen.
        const unread = rows.filter((r) => !r.readAt);
        const subjects = ctx ? await this.notifier.subjects(tx, ctx, unread) : new Map();
        const visible = unread.filter((r) => subjects.has(r.id));
        if (visible.length === 0 || !rows[0]) return { ids: [], previous, to: '', message: null };
        const items = visible.slice(0, DIGEST_ITEMS).map((n) => {
          const { title, details, url } = notificationEmail({
            titleKey: n.titleKey,
            count: n.groupCount,
            params: n.params as Record<string, string | null>,
            subject: subjects.get(n.id),
            locale,
            timeZone: timezone,
            baseUrl: this.env.WEB_BASE_URL,
          });
          return { title, details, url };
        });
        return {
          ids: rows.map((r) => r.id),
          previous,
          to: rows[0].recipient.email,
          message: digestEmail({
            period,
            items,
            more: visible.length - items.length,
            locale,
            baseUrl: this.env.WEB_BASE_URL,
          }),
        };
      },
      { organizationId },
    );
    if (!claimed?.message) return;
    const { ids, previous, to, message } = claimed;
    try {
      await this.mail.send({
        id: `digest:${period}:${recipientId}:${now.toISOString()}`,
        to,
        ...message,
      });
    } catch (error) {
      await this.tenantDb.run(
        async (tx) => {
          await tx.notification.updateMany({
            where: { id: { in: ids } },
            data: { digestedAt: null },
          });
          await tx.userPreference.update({
            where: { memberId: recipientId },
            data: { [field]: previous },
          });
        },
        { organizationId },
      );
      throw error;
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
