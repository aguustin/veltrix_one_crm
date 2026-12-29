import { Inject, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  MAX_WEBHOOKS,
  WEBHOOK_OBJECTS,
  WEBHOOK_PING,
  webhookObjectOf,
  type CreateWebhook,
  type UpdateWebhook,
  type WebhookDeliveryDto,
  type WebhookDto,
  type WebhookEvent,
} from '@crm/contracts';
import type { Prisma } from '@crm/db';
import { newId, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { ENV } from '../../core/config/config.module';
import type { Env } from '../../core/config/env';
import { currentOrganizationId, onCommit, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { AccessService } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { WEBHOOKS_FEATURE } from './api-client-auth';
import { orgEntitlements } from './api-clients.service';
import { hasApiScope } from './api-scopes';
import { assertWebhookUrl, UnsafeUrlError } from './safe-http';
import { newWebhookSecret } from './secret-box';
import { WebhookDispatcher } from './webhook-dispatcher';

const INCLUDE = {
  apiClient: { select: { id: true, name: true, status: true, scopes: true } },
} as const;
type Row = Prisma.WebhookSubscriptionGetPayload<{ include: typeof INCLUDE }>;

const PAGE = 50;

/** Suscripciones de webhooks (E14). Sin el plan se pueden ver, pausar y borrar, no crear (D40). */
@Injectable()
export class WebhooksService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: AccessService,
    private readonly dispatcher: WebhookDispatcher,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {}

  list(): Promise<{ items: WebhookDto[] }> {
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.webhookSubscription.findMany({
        include: INCLUDE,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      return { items: rows.map(toDto) };
    });
  }

  create(input: CreateWebhook): Promise<WebhookDto & { secret: string }> {
    const url = this.checkUrl(input.url);
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.assertPlan(tx);
      if ((await tx.webhookSubscription.count()) >= MAX_WEBHOOKS) {
        throw new AppError(ErrorCode.conflict, 'too_many_webhooks');
      }
      const client = await tx.apiClient.findFirst({ where: { id: input.apiClientId } });
      if (!client || client.status !== 'active') {
        throw new AppError(ErrorCode.validationFailed, undefined, [
          { path: 'apiClientId', code: 'invalid' },
        ]);
      }
      this.assertEventsInScope(input.events, client.scopes);
      const secret = newWebhookSecret();
      const id = newId();
      await tx.webhookSubscription.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          apiClientId: client.id,
          url,
          description: input.description ?? null,
          events: input.events,
          secretCiphertext: this.dispatcher.secrets.seal(secret),
          secretHint: secret.slice(-4),
          createdBy: ctx.memberId,
        },
      });
      await this.audit.record(tx, {
        category: 'administration',
        action: 'webhook.created',
        entityType: 'webhook',
        entityId: id,
        changes: {
          url: { from: null, to: url },
          events: { from: null, to: input.events },
          apiClientId: { from: null, to: client.id },
        },
      });
      return { ...toDto(await this.find(tx, id)), secret };
    });
  }

  update(id: string, { version, ...input }: UpdateWebhook): Promise<WebhookDto> {
    const url = input.url === undefined ? undefined : this.checkUrl(input.url);
    return this.tenantDb.run(async (tx) => {
      const before = await this.find(tx, id);
      if (before.version !== version) throw new AppError(ErrorCode.versionConflict);
      if (input.events) this.assertEventsInScope(input.events, before.apiClient.scopes);
      const reactivates = input.status === 'active' && before.status !== 'active';
      if (reactivates || input.events) await this.assertPlan(tx);
      if (reactivates && before.apiClient.status !== 'active') {
        throw new AppError(ErrorCode.conflict, 'client_revoked');
      }
      await tx.webhookSubscription.update({
        where: { id },
        data: {
          ...(url !== undefined ? { url } : {}),
          ...(input.events ? { events: input.events } : {}),
          ...(input.description !== undefined ? { description: input.description ?? null } : {}),
          ...(input.status ? { status: input.status } : {}),
          ...(reactivates ? { consecutiveFailures: 0, disabledAt: null } : {}),
          version: { increment: 1 },
        },
      });
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      if (url !== undefined && url !== before.url) changes.url = { from: before.url, to: url };
      if (input.events) changes.events = { from: before.events, to: input.events };
      if (input.status && input.status !== before.status) {
        changes.status = { from: before.status, to: input.status };
      }
      await this.audit.record(tx, {
        category: 'administration',
        action: 'webhook.updated',
        entityType: 'webhook',
        entityId: id,
        changes: changes as Prisma.InputJsonObject,
      });
      return toDto(await this.find(tx, id));
    });
  }

  /** Secreto nuevo: el anterior deja de valer en el acto. Se muestra una sola vez. */
  rotateSecret(id: string): Promise<WebhookDto & { secret: string }> {
    return this.tenantDb.run(async (tx) => {
      await this.find(tx, id);
      const secret = newWebhookSecret();
      await tx.webhookSubscription.update({
        where: { id },
        data: {
          secretCiphertext: this.dispatcher.secrets.seal(secret),
          secretHint: secret.slice(-4),
          version: { increment: 1 },
        },
      });
      await this.audit.record(tx, {
        category: 'administration',
        action: 'webhook.secret_rotated',
        entityType: 'webhook',
        entityId: id,
      });
      return { ...toDto(await this.find(tx, id)), secret };
    });
  }

  /** Borra la suscripción y su registro de entregas. */
  remove(id: string): Promise<void> {
    return this.tenantDb.run(async (tx) => {
      const before = await this.find(tx, id);
      await tx.webhookSubscription.delete({ where: { id } });
      await this.audit.record(tx, {
        category: 'administration',
        action: 'webhook.deleted',
        entityType: 'webhook',
        entityId: id,
        changes: { url: { from: before.url, to: null } },
      });
    });
  }

  deliveries(
    id: string,
    query: { cursor?: string | undefined; status?: 'pending' | 'succeeded' | 'failed' | undefined },
  ): Promise<{ items: WebhookDeliveryDto[]; nextCursor: string | null }> {
    return this.tenantDb.run(async (tx) => {
      await this.find(tx, id);
      const rows = await tx.webhookDelivery.findMany({
        where: {
          subscriptionId: id,
          ...(query.status ? { status: query.status } : {}),
          ...(query.cursor ? { id: { lt: query.cursor } } : {}),
        },
        orderBy: { id: 'desc' },
        take: PAGE + 1,
      });
      const page = rows.slice(0, PAGE);
      return {
        items: page.map(toDelivery),
        nextCursor: rows.length > PAGE ? (page.at(-1)?.id ?? null) : null,
      };
    });
  }

  /** Vuelve a enviar una entrega (con el mismo id de evento) y reinicia sus reintentos. */
  redeliver(id: string, deliveryId: string): Promise<WebhookDeliveryDto> {
    const organizationId = currentOrganizationId();
    return this.tenantDb.run(async (tx) => {
      const sub = await this.find(tx, id);
      if (sub.status !== 'active') throw new AppError(ErrorCode.conflict, 'webhook_inactive');
      const d = await tx.webhookDelivery.findFirst({
        where: { id: deliveryId, subscriptionId: id },
      });
      if (!d) throw new AppError(ErrorCode.notFound);
      if (d.status === 'pending') return toDelivery(d);
      const now = this.clock.now();
      const updated = await tx.webhookDelivery.update({
        where: { id: d.id },
        data: { status: 'pending', attempts: 0, nextAttemptAt: now, error: null },
      });
      const attempt = `manual${now.getTime()}`;
      onCommit(() => void this.dispatcher.enqueue(organizationId, d.id, attempt, 0));
      return toDelivery(updated);
    });
  }

  /** Envía un `webhook.ping` para probar la dirección y la firma. Sin reintentos. */
  ping(id: string): Promise<WebhookDeliveryDto> {
    const organizationId = currentOrganizationId();
    return this.tenantDb.run(async (tx) => {
      const sub = await this.find(tx, id);
      if (sub.apiClient.status !== 'active')
        throw new AppError(ErrorCode.conflict, 'client_revoked');
      const eventId = newId();
      const now = this.clock.now();
      const row = await tx.webhookDelivery.create({
        data: {
          id: newId(),
          organizationId,
          subscriptionId: id,
          eventId,
          eventType: WEBHOOK_PING,
          payload: {
            id: eventId,
            type: WEBHOOK_PING,
            apiVersion: 'v1',
            occurredAt: now.toISOString(),
            data: { object: 'webhook', id },
          },
          nextAttemptAt: now,
        },
      });
      onCommit(() => void this.dispatcher.enqueue(organizationId, row.id, 0, 0));
      return toDelivery(row);
    });
  }

  private checkUrl(raw: string): string {
    try {
      return assertWebhookUrl(raw, this.env.WEBHOOK_ALLOW_PRIVATE_URLS).toString();
    } catch (e) {
      if (e instanceof UnsafeUrlError) {
        throw new AppError(ErrorCode.webhookUrlNotAllowed, e.message, [
          { path: 'url', code: e.message },
        ]);
      }
      throw e;
    }
  }

  /** Un evento sólo se puede pedir si el cliente puede leer ese módulo. */
  private assertEventsInScope(events: WebhookEvent[], scopes: readonly string[]): void {
    const out = events.filter(
      (e) => !hasApiScope(scopes, WEBHOOK_OBJECTS[webhookObjectOf(e)], 'read'),
    );
    if (out.length > 0) {
      throw new AppError(ErrorCode.validationFailed, undefined, [
        { path: 'events', code: 'out_of_scope', message: out.join(',') },
      ]);
    }
  }

  private async assertPlan(tx: Tx): Promise<void> {
    const ent = await orgEntitlements(tx);
    if (!ent?.features?.includes(WEBHOOKS_FEATURE)) {
      throw new AppError(ErrorCode.featureNotAvailable, WEBHOOKS_FEATURE);
    }
  }

  private async find(tx: Tx, id: string): Promise<Row> {
    const row = await tx.webhookSubscription.findFirst({ where: { id }, include: INCLUDE });
    if (!row) throw new AppError(ErrorCode.notFound);
    return row;
  }
}

function toDto(r: Row): WebhookDto {
  return {
    id: r.id,
    url: r.url,
    description: r.description,
    events: r.events as WebhookEvent[],
    apiClient: {
      id: r.apiClient.id,
      name: r.apiClient.name,
      status: r.apiClient.status === 'revoked' ? 'revoked' : 'active',
    },
    status: r.status as WebhookDto['status'],
    consecutiveFailures: r.consecutiveFailures,
    lastDeliveryAt: r.lastDeliveryAt?.toISOString() ?? null,
    disabledAt: r.disabledAt?.toISOString() ?? null,
    secretHint: r.secretHint,
    createdAt: r.createdAt.toISOString(),
    version: r.version,
  };
}

function toDelivery(d: Prisma.WebhookDeliveryGetPayload<object>): WebhookDeliveryDto {
  return {
    id: d.id,
    eventId: d.eventId,
    eventType: d.eventType,
    status: d.status as WebhookDeliveryDto['status'],
    attempts: d.attempts,
    responseStatus: d.responseStatus,
    error: d.error,
    durationMs: d.durationMs,
    createdAt: d.createdAt.toISOString(),
    deliveredAt: d.deliveredAt?.toISOString() ?? null,
    nextAttemptAt: d.nextAttemptAt?.toISOString() ?? null,
  };
}
