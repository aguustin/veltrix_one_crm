import { Inject, Injectable } from '@nestjs/common';
import {
  ASSIGNMENT_NOTIFICATIONS,
  ErrorCode,
  type NotificationDto,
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

/** Bandeja y preferencias. Todo se limita a las notificaciones de quien consulta. */
@Injectable()
export class NotificationsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly notifier: Notifier,
    private readonly realtime: Realtime,
    private readonly audit: AuditService,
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
      const rows = await tx.notification.findMany({
        where: {
          AND: [
            this.inbox(ctx.memberId),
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

  // ── Preferencias ─────────────────────────────────────────────
  mine(): Promise<NotificationPreferences> {
    return this.read(this.access.current().memberId);
  }

  updateMine({ items }: UpdateNotificationPreferences): Promise<NotificationPreferences> {
    const { memberId } = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.save(tx, memberId, items);
      return { items: await this.notifier.preferences(tx, memberId) };
    });
  }

  defaults(): Promise<NotificationPreferences> {
    return this.read(null);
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
      return { items: await this.notifier.preferences(tx, null) };
    });
  }

  private read(memberId: string | null): Promise<NotificationPreferences> {
    return this.tenantDb.run(async (tx) => ({
      items: await this.notifier.preferences(tx, memberId),
    }));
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
  private inbox(recipientId: string): Prisma.NotificationWhereInput {
    return { recipientId, inApp: true, parentId: null };
  }

  /** Las otras pestañas del usuario actualizan su contador. */
  private changed(memberId: string): void {
    const organizationId = currentOrganizationId();
    onCommit(() => this.realtime.publish({ organizationId, memberId, signal: 'notifications' }));
  }
}
