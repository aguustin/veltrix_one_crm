import { createHmac } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import {
  WEBHOOK_EVENTS,
  WEBHOOK_MAX_FAILURES,
  WEBHOOK_OBJECTS,
  WEBHOOK_PING,
  webhookObjectOf,
  type WebhookEvent,
  type WebhookObject,
  type WebhookPayload,
} from '@crm/contracts';
import type { DomainEvent, Prisma } from '@crm/db';
import { newId, type Clock } from '@crm/shared';
import type { Job } from 'bullmq';
import { CLOCK } from '../../core/clock/clock';
import { ENV } from '../../core/config/config.module';
import type { Env } from '../../core/config/env';
import { requestContext } from '../../core/context/request-context';
import { onCommit, type Tx } from '../../core/db/prisma.service';
import { SystemDb } from '../../core/db/system-db';
import { TenantDb } from '../../core/db/tenant-db';
import { ConsumerRegistry } from '../../core/outbox/consumer-registry';
import { JobRegistry } from '../../core/queue/job-registry';
import { QueueService } from '../../core/queue/queue.service';
import { jobId, QueueName } from '../../core/queue/queues';
import { Scheduler } from '../../core/queue/scheduler';
import { AuditService } from '../audit/audit.service';
import { Notifier, type NotificationLink } from '../notifications/notifier';
import { WEBHOOKS_FEATURE } from './api-client-auth';
import { orgEntitlements } from './api-clients.service';
import { hasApiScope } from './api-scopes';
import { postJson } from './safe-http';
import { SecretBox } from './secret-box';

export const DELIVER_JOB = 'webhooks.deliver';
const MAINTENANCE_JOB = 'webhooks.maintenance';
/** Espera antes de cada reintento: 8 intentos en algo más de un día y medio. */
const RETRY_DELAYS_MS = [60, 300, 1800, 7200, 21600, 43200, 86400].map((s) => s * 1000);
const TIMEOUT_MS = 10_000;
const RETENTION_DAYS = 30;

interface DeliverJob {
  organizationId: string;
  deliveryId: string;
}

const PUBLIC_BY_INTERNAL = new Map<string, WebhookEvent>(
  (Object.entries(WEBHOOK_EVENTS) as [WebhookEvent, string][]).map(([pub, internal]) => [
    internal,
    pub,
  ]),
);

const LINK_KEY: Record<WebhookObject, keyof NotificationLink> = {
  customer: 'partyId',
  lead: 'leadId',
  opportunity: 'opportunityId',
  proposal: 'proposalId',
  activity: 'activityId',
  service: 'serviceId',
};

/** Firma `t=<unix>,v1=<hex>`: HMAC-SHA256 con el secreto sobre `<t>.<cuerpo>`. */
export function signWebhook(secret: string, timestamp: number, body: string): string {
  const v1 = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return `t=${timestamp},v1=${v1}`;
}

/**
 * Webhooks (E14): por cada evento de dominio del catálogo público se crea una entrega por
 * suscripción activa, sólo si el cliente tiene alcance de lectura del módulo y su rol ve el
 * registro (decidido el 2026-12-28). El envío corre fuera de la transacción, con reintentos.
 */
@Injectable()
export class WebhookDispatcher implements OnModuleInit {
  private readonly logger = new Logger(WebhookDispatcher.name);
  readonly secrets: SecretBox;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly consumers: ConsumerRegistry,
    private readonly jobs: JobRegistry,
    private readonly queues: QueueService,
    private readonly scheduler: Scheduler,
    private readonly systemDb: SystemDb,
    private readonly tenantDb: TenantDb,
    private readonly notifier: Notifier,
    private readonly audit: AuditService,
  ) {
    this.secrets = new SecretBox(env.INTEGRATIONS_ENCRYPTION_KEY);
  }

  onModuleInit(): void {
    this.consumers.register({
      name: 'integrations.webhooks',
      eventTypes: [...PUBLIC_BY_INTERNAL.keys()],
      handle: async (event, tx) => {
        await this.fanOut(event, tx);
      },
    });
    this.jobs.register(QueueName.webhooks, DELIVER_JOB, (job: Job) => {
      const { organizationId, deliveryId } = job.data as DeliverJob;
      return requestContext.run(
        { requestId: `job:${job.id}`, actorType: 'system', organizationId },
        () => this.deliver(organizationId, deliveryId),
      );
    });
    this.scheduler.register({
      id: 'webhooks-maintenance',
      queue: QueueName.maintenance,
      jobName: MAINTENANCE_JOB,
      everyMs: 5 * 60_000,
    });
    this.jobs.register(QueueName.maintenance, MAINTENANCE_JOB, () => this.maintenance());
  }

  /** Crea las entregas de un evento. Corre en la transacción del recibo del consumidor. */
  async fanOut(event: DomainEvent, tx: Tx): Promise<string[]> {
    const type = PUBLIC_BY_INTERNAL.get(event.eventType);
    if (!type) return [];
    const ent = await orgEntitlements(tx);
    if (!ent?.features?.includes(WEBHOOKS_FEATURE)) return [];
    const subs = await tx.webhookSubscription.findMany({
      where: { status: 'active', events: { has: type }, apiClient: { status: 'active' } },
      select: { id: true, apiClient: { select: { memberId: true, scopes: true } } },
    });
    if (subs.length === 0) return [];

    const object = webhookObjectOf(type);
    const resource = WEBHOOK_OBJECTS[object];
    const fields = (event.payload as { fields?: unknown } | null)?.fields;
    const payload: WebhookPayload = {
      id: event.id,
      type,
      apiVersion: 'v1',
      occurredAt: event.occurredAt.toISOString(),
      data: {
        object,
        id: event.entityId,
        ...(Array.isArray(fields) && fields.every((f) => typeof f === 'string')
          ? { fields: fields as string[] }
          : {}),
      },
    };
    const link: NotificationLink = { [LINK_KEY[object]]: event.entityId };
    const created: string[] = [];
    for (const sub of subs) {
      const { memberId, scopes } = sub.apiClient;
      if (!hasApiScope(scopes, resource, 'read')) continue;
      if (!(await this.visible(tx, memberId, resource, type, link))) continue;
      const id = newId();
      const res = await tx.webhookDelivery.createMany({
        data: {
          id,
          organizationId: event.organizationId,
          subscriptionId: sub.id,
          eventId: event.id,
          eventType: type,
          payload: payload as unknown as Prisma.InputJsonObject,
          nextAttemptAt: this.clock.now(),
        },
        skipDuplicates: true,
      });
      if (res.count > 0) created.push(id);
    }
    const organizationId = event.organizationId;
    onCommit(() => {
      for (const deliveryId of created) void this.enqueue(organizationId, deliveryId, 0, 0);
    });
    return created;
  }

  /**
   * El rol del cliente ve el registro. Un registro eliminado ya no se puede consultar: el aviso de
   * su eliminación sólo llega a clientes que ven todo el módulo.
   */
  private async visible(
    tx: Tx,
    memberId: string,
    resource: (typeof WEBHOOK_OBJECTS)[WebhookObject],
    type: WebhookEvent,
    link: NotificationLink,
  ): Promise<boolean> {
    if (type.endsWith('.deleted')) {
      const ctx = await this.notifier.contextOf(tx, memberId);
      return ctx?.permissions[`${resource}.view`].scope === 'org';
    }
    return this.notifier.canSee(tx, memberId, link);
  }

  async enqueue(
    organizationId: string,
    deliveryId: string,
    attempt: number | string,
    delay: number,
  ): Promise<void> {
    await this.queues
      .get(QueueName.webhooks)
      .add(DELIVER_JOB, { organizationId, deliveryId } satisfies DeliverJob, {
        jobId: jobId('webhook', deliveryId, String(attempt)),
        delay,
        removeOnComplete: true,
        removeOnFail: 100,
      });
  }

  /** Un intento de entrega. Los reintentos se programan acá, no con los de BullMQ. */
  async deliver(organizationId: string, deliveryId: string): Promise<{ status: string }> {
    const loaded = await this.tenantDb.run(
      async (tx) => {
        const d = await tx.webhookDelivery.findFirst({
          where: { id: deliveryId },
          include: { subscription: { include: { apiClient: { select: { status: true } } } } },
        });
        if (!d || d.status !== 'pending') return null;
        const ent = await orgEntitlements(tx);
        return { d, webhooks: ent?.features?.includes(WEBHOOKS_FEATURE) ?? false };
      },
      { organizationId },
    );
    if (!loaded) return { status: 'skipped' };
    const { d, webhooks } = loaded;
    const sub = d.subscription;
    const ping = d.eventType === WEBHOOK_PING;
    if (!webhooks || sub.apiClient.status !== 'active' || (!ping && sub.status !== 'active')) {
      await this.tenantDb.run(
        (tx) =>
          tx.webhookDelivery.update({
            where: { id: d.id },
            data: { status: 'failed', error: 'subscription_inactive', nextAttemptAt: null },
          }),
        { organizationId },
      );
      return { status: 'failed' };
    }

    const body = JSON.stringify(d.payload);
    const timestamp = Math.floor(this.clock.now().getTime() / 1000);
    const result = await postJson(
      sub.url,
      body,
      {
        'user-agent': 'Veltrix-CRM-Webhooks/1',
        'veltrix-event-id': d.eventId,
        'veltrix-event-type': d.eventType,
        'veltrix-delivery-id': d.id,
        'veltrix-signature': signWebhook(this.secrets.open(sub.secretCiphertext), timestamp, body),
      },
      { allowPrivate: this.env.WEBHOOK_ALLOW_PRIVATE_URLS, timeoutMs: TIMEOUT_MS },
    );
    const ok = result.status !== null && result.status >= 200 && result.status < 300;
    const attempts = d.attempts + 1;
    const now = this.clock.now();
    const retryIn = !ok && !ping ? RETRY_DELAYS_MS[attempts - 1] : undefined;

    await this.tenantDb.run(
      async (tx) => {
        await tx.webhookDelivery.update({
          where: { id: d.id },
          data: {
            attempts,
            responseStatus: result.status,
            error: ok ? null : (result.error ?? `http_${result.status}`).slice(0, 500),
            durationMs: result.durationMs,
            status: ok ? 'succeeded' : retryIn === undefined ? 'failed' : 'pending',
            deliveredAt: ok ? now : null,
            nextAttemptAt: retryIn === undefined ? null : new Date(now.getTime() + retryIn),
          },
        });
        if (ping) return;
        if (ok) {
          await tx.webhookSubscription.update({
            where: { id: sub.id },
            data: { consecutiveFailures: 0, lastDeliveryAt: now },
          });
          return;
        }
        const updated = await tx.webhookSubscription.update({
          where: { id: sub.id },
          data: { consecutiveFailures: { increment: 1 }, lastDeliveryAt: now },
        });
        if (updated.status === 'active' && updated.consecutiveFailures >= WEBHOOK_MAX_FAILURES) {
          await this.disable(tx, sub.id, sub.createdBy, updated.apiClientId);
        }
      },
      { organizationId },
    );
    if (retryIn !== undefined) await this.enqueue(organizationId, d.id, attempts, retryIn);
    return { status: ok ? 'succeeded' : 'failed' };
  }

  private async disable(tx: Tx, id: string, createdBy: string, apiClientId: string): Promise<void> {
    await tx.webhookSubscription.update({
      where: { id },
      data: { status: 'disabled', disabledAt: this.clock.now(), version: { increment: 1 } },
    });
    await this.audit.record(tx, {
      category: 'administration',
      action: 'webhook.disabled',
      entityType: 'webhook',
      entityId: id,
      changes: { status: { from: 'active', to: 'disabled' } },
      context: { reason: 'consecutive_failures', failures: WEBHOOK_MAX_FAILURES },
    });
    const client = await tx.apiClient.findFirst({
      where: { id: apiClientId },
      select: { memberId: true },
    });
    await this.notifier.notify(tx, {
      type: 'webhook_disabled',
      titleKey: 'webhook_disabled',
      recipientId: createdBy,
      params: { memberId: client?.memberId ?? null, failures: WEBHOOK_MAX_FAILURES },
      dedupeKey: `webhook_disabled:${id}`,
    });
  }

  /** Reencola entregas que la cola perdió y borra las de más de 30 días. */
  private async maintenance(): Promise<{ resumed: number; purged: number }> {
    let resumed = 0;
    let purged = 0;
    const now = this.clock.now();
    const stale = new Date(now.getTime() - 2 * 60_000);
    const old = new Date(now.getTime() - RETENTION_DAYS * 86_400_000);
    const orgs = (await this.systemDb.listOrganizations()).filter((x) => x.status === 'active');
    for (const o of orgs) {
      await requestContext.run(
        { requestId: `job:${MAINTENANCE_JOB}`, actorType: 'system', organizationId: o.id },
        async () => {
          const { rows, removed } = await this.tenantDb.run(
            async (tx) => {
              const pending = await tx.webhookDelivery.findMany({
                where: { status: 'pending', nextAttemptAt: { lt: stale } },
                select: { id: true, attempts: true },
                take: 500,
              });
              const del = await tx.webhookDelivery.deleteMany({
                where: { createdAt: { lt: old } },
              });
              return { rows: pending, removed: del.count };
            },
            { organizationId: o.id },
          );
          purged += removed;
          for (const r of rows) {
            // Id nuevo por vuelta: el job perdido puede seguir registrado como fallido.
            await this.enqueue(
              o.id,
              r.id,
              `${r.attempts}r${Math.floor(now.getTime() / 300_000)}`,
              0,
            );
            resumed += 1;
          }
        },
      );
    }
    if (resumed > 0) this.logger.log({ resumed, purged }, 'Entregas de webhooks reencoladas');
    return { resumed, purged };
  }
}
