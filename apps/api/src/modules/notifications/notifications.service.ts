import { Inject, Injectable } from '@nestjs/common';
import {
  ASSIGNMENT_NOTIFICATIONS,
  ErrorCode,
  MAX_SNOOZE_DAYS,
  type NotificationDto,
  type NotificationSchedule,
  type PushConfig,
  type PushSubscribe,
  type SnoozeNotification,
  type UpdateNotificationSchedule,
  type NotificationPage,
  type NotificationPreferences,
  type NotificationQuery,
  type UpdateNotificationPreferences,
} from '@crm/contracts';
import type { Prisma } from '@crm/db';
import { newId, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { keyset } from '../../core/db/keyset';
import { currentOrganizationId, onCommit, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { Realtime } from '../../core/realtime/realtime';
import { AccessService } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { Notifier } from './notifier';
import { PushSender } from './push';
import { toClock, toMinutes } from './schedule';

/** Bandeja y preferencias. Todo se limita a las notificaciones de quien consulta. */
@Injectable()
export class NotificationsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly notifier: Notifier,
    private readonly realtime: Realtime,
    private readonly audit: AuditService,
    private readonly push: PushSender,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  list(query: NotificationQuery): Promise<NotificationPage> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const page = keyset(
        [{ field: 'createdAt', dir: 'desc', date: true }],
        query.cursor,
        query.limit,
      );
      const now = this.clock.now();
      const rows = await tx.notification.findMany({
        where: {
          AND: [
            query.filter === 'snoozed'
              ? { ...this.base(ctx.memberId), snoozedUntil: { gt: now } }
              : this.inbox(ctx.memberId),
            query.filter === 'unread' ? { readAt: null } : {},
            query.filter === 'assignments' ? { type: { in: [...ASSIGNMENT_NOTIFICATIONS] } } : {},
            (page.where ?? {}) as Prisma.NotificationWhereInput,
          ],
        },
        orderBy: page.orderBy as Prisma.NotificationOrderByWithRelationInput[],
        take: page.take,
      });
      const { items, nextCursor } = page.page(rows);
      const subjects = await this.notifier.subjects(tx, ctx, items);
      return {
        nextCursor,
        items: items.map((n): NotificationDto => ({
          id: n.id,
          type: n.type as NotificationDto['type'],
          titleKey: n.titleKey,
          params: n.params as Record<string, unknown>,
          count: n.groupCount,
          subject: subjects.get(n.id) ?? null,
          readAt: n.readAt?.toISOString() ?? null,
          createdAt: n.createdAt.toISOString(),
          snoozedUntil:
            n.snoozedUntil && n.snoozedUntil > now ? n.snoozedUntil.toISOString() : null,
        })),
      };
    });
  }

  unread(): Promise<{ unread: number }> {
    const { memberId } = this.access.current();
    return this.tenantDb.run(async (tx) => ({
      unread: await tx.notification.count({ where: { ...this.inbox(memberId), readAt: null } }),
    }));
  }

  mark(id: string, read: boolean): Promise<void> {
    const { memberId } = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const { count } = await tx.notification.updateMany({
        where: { ...this.inbox(memberId), id },
        data: { readAt: read ? this.clock.now() : null },
      });
      if (count === 0) throw new AppError(ErrorCode.notFound);
      this.changed(memberId);
    });
  }

  markAll(): Promise<void> {
    const { memberId } = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await tx.notification.updateMany({
        where: { ...this.inbox(memberId), readAt: null },
        data: { readAt: this.clock.now() },
      });
      this.changed(memberId);
    });
  }

  /** E13: posponer hasta una fecha (como máximo 30 días); null la devuelve a la bandeja ahora. */
  snooze(id: string, { until }: SnoozeNotification): Promise<void> {
    const { memberId } = this.access.current();
    const now = this.clock.now();
    const at = until ? new Date(until) : null;
    if (at && (at <= now || at.getTime() - now.getTime() > MAX_SNOOZE_DAYS * 86_400_000)) {
      throw new AppError(ErrorCode.validationFailed, undefined, [
        { path: 'until', code: 'out_of_range' },
      ]);
    }
    return this.tenantDb.run(async (tx) => {
      const { count } = await tx.notification.updateMany({
        where: { ...this.base(memberId), id },
        data: at ? { snoozedUntil: at } : { snoozedUntil: null, createdAt: now },
      });
      if (count === 0) throw new AppError(ErrorCode.notFound);
      this.changed(memberId);
    });
  }

  // ── Preferencias ─────────────────────────────────────────────
  mine(): Promise<NotificationPreferences> {
    const { memberId } = this.access.current();
    return this.tenantDb.run(async (tx) => ({
      items: await this.notifier.preferences(tx, memberId),
      schedule: await this.schedule(tx, memberId),
    }));
  }

  updateMine({ items }: UpdateNotificationPreferences): Promise<NotificationPreferences> {
    const { memberId } = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.save(tx, memberId, items);
      return {
        items: await this.notifier.preferences(tx, memberId),
        schedule: await this.schedule(tx, memberId),
      };
    });
  }

  /** E13: hora de los resúmenes y horario silencioso propios. */
  updateSchedule(input: UpdateNotificationSchedule): Promise<NotificationSchedule> {
    const { memberId } = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const data = {
        digestHour: input.digestHour,
        digestWeekday: input.digestWeekday,
        quietStart: input.quietStart === null ? null : toMinutes(input.quietStart),
        quietEnd: input.quietEnd === null ? null : toMinutes(input.quietEnd),
      };
      await tx.userPreference.upsert({
        where: { memberId },
        create: { memberId, organizationId: currentOrganizationId(), ...data },
        update: data,
      });
      return this.schedule(tx, memberId);
    });
  }

  private async schedule(tx: Tx, memberId: string): Promise<NotificationSchedule> {
    const p = await tx.userPreference.findUnique({ where: { memberId } });
    return {
      digestHour: p?.digestHour ?? 8,
      digestWeekday: p?.digestWeekday ?? 1,
      quietStart: p?.quietStart === null || !p ? null : toClock(p.quietStart),
      quietEnd: p?.quietEnd === null || !p ? null : toClock(p.quietEnd),
    };
  }

  // ── Push (E13) ───────────────────────────────────────────────
  pushConfig(): PushConfig {
    return { publicKey: this.push.publicKey };
  }

  /** Un navegador por suscripción; si el mismo navegador ya estaba, pasa a quien la registra ahora. */
  subscribe(input: PushSubscribe, userAgent: string | null): Promise<void> {
    if (!this.push.available) throw new AppError(ErrorCode.serviceUnavailable);
    const { memberId } = this.access.current();
    const organizationId = currentOrganizationId();
    return this.tenantDb.run(async (tx) => {
      const data = {
        memberId,
        keys: input.keys,
        userAgent: userAgent?.slice(0, 300) ?? null,
        lastUsedAt: this.clock.now(),
      };
      await tx.pushSubscription.upsert({
        where: { organizationId_endpoint: { organizationId, endpoint: input.endpoint } },
        create: { id: newId(), organizationId, endpoint: input.endpoint, ...data },
        update: data,
      });
    });
  }

  unsubscribe(endpoint: string): Promise<void> {
    const { memberId } = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await tx.pushSubscription.deleteMany({ where: { memberId, endpoint } });
    });
  }

  defaults(): Promise<NotificationPreferences> {
    return this.tenantDb.run(async (tx) => ({
      items: await this.notifier.preferences(tx, null),
      schedule: null,
    }));
  }

  updateDefaults({ items }: UpdateNotificationPreferences): Promise<NotificationPreferences> {
    return this.tenantDb.run(async (tx) => {
      await this.save(tx, null, items);
      await this.audit.record(tx, {
        category: 'administration',
        action: 'notifications.defaults_updated',
        entityType: 'organization',
        entityId: currentOrganizationId(),
        context: { items },
      });
      return { items: await this.notifier.preferences(tx, null), schedule: null };
    });
  }

  private async save(
    tx: Tx,
    memberId: string | null,
    items: UpdateNotificationPreferences['items'],
  ): Promise<void> {
    const organizationId = currentOrganizationId();
    for (const { type, channel, frequency } of items) {
      const where = { memberId, notificationType: type, channel };
      await tx.notificationPreference.deleteMany({ where });
      if (frequency) {
        await tx.notificationPreference.create({
          data: { id: newId(), organizationId, ...where, frequency },
        });
      }
    }
  }

  // ── Internos ─────────────────────────────────────────────────
  private base(recipientId: string): Prisma.NotificationWhereInput {
    return { recipientId, inApp: true, parentId: null };
  }

  /** La bandeja no muestra lo pospuesto hasta que vuelve. */
  private inbox(recipientId: string): Prisma.NotificationWhereInput {
    return {
      ...this.base(recipientId),
      OR: [{ snoozedUntil: null }, { snoozedUntil: { lte: this.clock.now() } }],
    };
  }

  /** Las otras pestañas del usuario actualizan su contador. */
  private changed(memberId: string): void {
    const organizationId = currentOrganizationId();
    onCommit(() => this.realtime.publish({ organizationId, memberId, signal: 'notifications' }));
  }
}
