import { Inject, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  MAX_CALENDAR_ITEMS,
  type ActivityCounts,
  type ActivityGroupQuery,
  type ActivityPage,
  type ActivityQuery,
  type CalendarDto,
  type CalendarQuery,
  type GroupsDto,
  type HistoryEntry,
  type MemberRef,
  type MyDay,
} from '@crm/contracts';
import type { Prisma } from '@crm/db';
import { localDate, startOfDay, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { groupCount } from '../../core/db/group-count';
import { keyset } from '../../core/db/keyset';
import type { Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import type { AccessContext } from '../access/access.service';
import { LookupsService } from '../customization/lookups.service';
import { PreferencesService } from '../settings/preferences.service';
import { ActivityAccess } from './activity-access';
import { activitySort, activityWhere, tabWhere } from './activity-filters';
import { ActivityReader, ROW_INCLUDE } from './activity-reader';
import { mainTime } from './activity-times';

type Where = Prisma.ActivityWhereInput;

const COUNT_LIMIT = 10_000;
const SECTION_LIMIT = 100;
const UPCOMING_DAYS = 7;

/** Listado, Mi día y calendario. */
@Injectable()
export class AgendaService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: ActivityAccess,
    private readonly reader: ActivityReader,
    private readonly lookups: LookupsService,
    private readonly preferences: PreferencesService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  query(query: ActivityQuery): Promise<ActivityPage> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const conditions = await this.conditions(tx, ctx, query);
      const page = keyset(activitySort(query.sort, query.tab), query.cursor, query.limit);
      const rows = await tx.activity.findMany({
        where: { AND: [...conditions, ...(page.where ? [page.where] : [])] },
        orderBy: page.orderBy as Prisma.ActivityOrderByWithRelationInput[],
        take: page.take,
        include: ROW_INCLUDE,
      });
      const { items, nextCursor } = page.page(rows);
      const total = query.cursor
        ? null
        : await tx.activity.count({ where: { AND: conditions }, take: COUNT_LIMIT + 1 });
      return {
        items: await this.reader.rows(tx, ctx, items),
        nextCursor,
        total: total === null ? null : Math.min(total, COUNT_LIMIT),
        totalCapped: total !== null && total > COUNT_LIMIT,
      };
    });
  }

  /** Agrupación de la tabla: cantidad por valor, con los mismos filtros que el listado. */
  groups(query: ActivityGroupQuery): Promise<GroupsDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) =>
      groupCount(
        (args) => tx.activity.groupBy(args as never) as never,
        query.groupBy,
        {
          AND: await this.conditions(tx, ctx, query),
        },
        (ids) => this.lookups.memberRefs(tx, ids),
      ),
    );
  }

  private async conditions(
    tx: Tx,
    ctx: AccessContext,
    query: Pick<ActivityQuery, 'tab' | 'filters' | 'q'>,
  ): Promise<Where[]> {
    const { timezone } = await this.preferences.effective(tx, ctx.memberId);
    const filters = { memberId: ctx.memberId, now: this.clock.now(), timezone };
    return [
      this.access.where(ctx),
      { deletedAt: null },
      ...tabWhere(query.tab, query.filters, filters),
      ...activityWhere(query.filters, filters),
      ...(query.q ? [{ subject: { contains: query.q, mode: 'insensitive' as const } }] : []),
    ];
  }

  myDay(): Promise<MyDay> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const { sections, completedToday } = await this.sections(tx, ctx);
      const read = async (where: Where, orderBy: Prisma.ActivityOrderByWithRelationInput) => {
        const rows = await tx.activity.findMany({
          where: { AND: [this.mine(ctx), where] },
          orderBy: [orderBy, { id: 'asc' }],
          take: SECTION_LIMIT,
          include: ROW_INCLUDE,
        });
        // Una reunión se ordena por su inicio y el resto por su vencimiento.
        rows.sort((a, b) => (mainTime(a)?.getTime() ?? 0) - (mainTime(b)?.getTime() ?? 0));
        return this.reader.rows(tx, ctx, rows);
      };
      const count = (where: Where) =>
        tx.activity.count({ where: { AND: [this.mine(ctx), where] } });
      return {
        overdue: await read(sections.overdue, { dueAt: 'asc' }),
        today: await read(sections.today, { dueAt: 'asc' }),
        upcoming: await read(sections.upcoming, { dueAt: 'asc' }),
        undated: await read(sections.undated, { createdAt: 'desc' }),
        counts: {
          overdue: await count(sections.overdue),
          today: await count(sections.today),
          upcoming: await count(sections.upcoming),
          undated: await count(sections.undated),
          completedToday: await tx.activity.count({
            where: { AND: [this.access.where(ctx), completedToday] },
          }),
        },
      };
    });
  }

  /** Contadores de la navegación. */
  counts(): Promise<ActivityCounts> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const { sections } = await this.sections(tx, ctx);
      const count = (where: Where) =>
        tx.activity.count({ where: { AND: [this.mine(ctx), where] } });
      return { overdue: await count(sections.overdue), today: await count(sections.today) };
    });
  }

  calendar({ from, to, ownerIds }: CalendarQuery): Promise<CalendarDto> {
    const ctx = this.access.current();
    const range = { gte: new Date(from), lt: new Date(to) };
    const owners = ownerIds.length > 0 ? ownerIds : [ctx.memberId];
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.activity.findMany({
        where: {
          AND: [
            this.access.where(ctx),
            { deletedAt: null, status: { not: 'cancelled' } },
            {
              OR: [
                { ownerId: { in: owners } },
                { type: 'meeting', participants: { some: { memberId: { in: owners } } } },
              ],
            },
            {
              OR: [
                { startAt: range },
                { startAt: { lt: range.gte }, endAt: { gt: range.gte } },
                { startAt: null, dueAt: range },
              ],
            },
          ],
        },
        orderBy: [{ startAt: 'asc' }, { dueAt: 'asc' }, { id: 'asc' }],
        take: MAX_CALENDAR_ITEMS + 1,
        include: ROW_INCLUDE,
      });
      return {
        items: await this.reader.rows(tx, ctx, rows.slice(0, MAX_CALENDAR_ITEMS)),
        capped: rows.length > MAX_CALENDAR_ITEMS,
      };
    });
  }

  /** Personas cuyo calendario puede superponer: según su alcance sobre las actividades. */
  calendarMembers(): Promise<{ items: MemberRef[] }> {
    const ctx = this.access.current();
    const { scope } = ctx.permissions['activities.view'];
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.member.findMany({
        where: {
          status: 'active',
          roleId: { not: null },
          ...(scope === 'org'
            ? {}
            : scope === 'team'
              ? { id: { in: [ctx.memberId, ...ctx.supervisedMemberIds] } }
              : { id: ctx.memberId }),
        },
        select: { id: true },
        orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
        take: 200,
      });
      const refs = await this.lookups.memberRefs(
        tx,
        rows.map((m) => m.id),
      );
      return { items: rows.map((m) => refs.get(m.id) as MemberRef) };
    });
  }

  history(id: string, cursor: string | undefined, limit: number) {
    const ctx = this.access.current();
    if (!this.access.has(ctx, 'audit.view')) throw new AppError(ErrorCode.forbidden);
    return this.tenantDb.run(async (tx) => {
      await this.access.load(tx, ctx, id);
      const page = keyset([{ field: 'occurredAt', dir: 'desc', date: true }], cursor, limit);
      const rows = await tx.auditLog.findMany({
        where: {
          AND: [
            { entityType: 'activity', entityId: id },
            (page.where ?? {}) as Prisma.AuditLogWhereInput,
          ],
        },
        orderBy: page.orderBy as Prisma.AuditLogOrderByWithRelationInput[],
        take: page.take,
      });
      const { items, nextCursor } = page.page(rows);
      const members = await this.lookups.memberRefs(
        tx,
        items.filter((r) => r.actorType === 'member').map((r) => r.actorId),
      );
      return {
        items: items.map((r): HistoryEntry => ({
          id: r.id,
          occurredAt: r.occurredAt.toISOString(),
          action: r.action,
          actorType: r.actorType,
          actor: members.get(r.actorId ?? '') ?? null,
          changes: (r.changes ?? {}) as Record<string, unknown>,
        })),
        nextCursor,
      };
    });
  }

  // ── Internos ─────────────────────────────────────────────────
  private mine(ctx: AccessContext): Where {
    return {
      AND: [this.access.where(ctx)],
      deletedAt: null,
      status: 'planned',
      ownerId: ctx.memberId,
    };
  }

  /** Los días se cuentan en la zona horaria de quien consulta (K28). */
  private async sections(tx: Tx, ctx: AccessContext) {
    const { timezone } = await this.preferences.effective(tx, ctx.memberId);
    const now = this.clock.now();
    const today = localDate(now, timezone);
    const start = startOfDay(today, timezone);
    const tomorrow = startOfDay(today, timezone, 1);
    return {
      sections: {
        overdue: { dueAt: { lt: now } },
        today: { dueAt: { gte: now, lt: tomorrow } },
        upcoming: { dueAt: { gte: tomorrow, lt: startOfDay(today, timezone, UPCOMING_DAYS + 1) } },
        undated: { dueAt: null },
      } satisfies Record<string, Where>,
      completedToday: {
        ownerId: ctx.memberId,
        deletedAt: null,
        status: 'completed',
        completedAt: { gte: start, lt: tomorrow },
      } satisfies Where,
    };
  }
}
