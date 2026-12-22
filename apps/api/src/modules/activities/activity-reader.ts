import { Inject, Injectable } from '@nestjs/common';
import type {
  ActivityDto,
  ActivityRow,
  CustomerRef,
  LeadRef,
  OpportunityRef,
  MemberRef,
  RichTextNode,
} from '@crm/contracts';
import type { Prisma } from '@crm/db';
import type { Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import type { Tx } from '../../core/db/prisma.service';
import type { AccessContext } from '../access/access.service';
import { PartyAccess } from '../customers/party-access';
import { LookupsService } from '../customization/lookups.service';
import { LeadAccess } from '../leads/lead-access';
import { OpportunityAccess } from '../sales/opportunity-access';
import { ActivityAccess } from './activity-access';
import { isOverdue, mainTime } from './activity-times';
import { fromRRule } from './recurrence';

export const ROW_INCLUDE = {
  links: {
    orderBy: [{ isPrimary: 'desc' }, { id: 'asc' }],
    select: { partyId: true, leadId: true, opportunityId: true },
  },
  _count: { select: { participants: true } },
} satisfies Prisma.ActivityInclude;
export const DETAIL_INCLUDE = {
  ...ROW_INCLUDE,
  participants: { orderBy: { id: 'asc' } },
  reminders: { orderBy: { minutesBefore: 'asc' } },
  recurrence: true,
} satisfies Prisma.ActivityInclude;

type RowModel = Prisma.ActivityGetPayload<{ include: typeof ROW_INCLUDE }>;
type DetailModel = Prisma.ActivityGetPayload<{ include: typeof DETAIL_INCLUDE }>;

const iso = (d: Date | null) => d?.toISOString() ?? null;

/** Arma las respuestas. Recibe filas ya filtradas por `ActivityAccess.where`. */
@Injectable()
export class ActivityReader {
  constructor(
    private readonly access: ActivityAccess,
    private readonly parties: PartyAccess,
    private readonly leads: LeadAccess,
    private readonly opportunities: OpportunityAccess,
    private readonly lookups: LookupsService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async rows(tx: Tx, ctx: AccessContext, rows: RowModel[]): Promise<ActivityRow[]> {
    const members = await this.lookups.memberRefs(
      tx,
      rows.flatMap((a) => [a.ownerId, a.assignedBy]),
    );
    const customers = await this.parties.refs(
      tx,
      ctx,
      rows.flatMap((a) => a.links.map((l) => l.partyId)),
    );
    const leads = await this.leads.refs(
      tx,
      ctx,
      rows.flatMap((a) => a.links.flatMap((l) => (l.leadId ? [l.leadId] : []))),
    );
    const opportunities = await this.opportunities.refs(
      tx,
      ctx,
      rows.flatMap((a) => a.links.map((l) => l.opportunityId)),
    );
    const now = this.clock.now();
    return rows.map((a) => {
      const subject = { ...a, personal: a.links.length === 0 };
      return {
        id: a.id,
        type: a.type,
        subject: a.subject,
        status: a.status,
        priority: a.priority,
        categoryId: a.categoryId,
        outcomeId: a.outcomeId,
        direction: a.direction,
        location: a.location,
        dueAt: iso(a.dueAt),
        startAt: iso(a.startAt),
        endAt: iso(a.endAt),
        allDay: a.allDay,
        timezone: a.timezone,
        durationMinutes: a.durationMinutes,
        completedAt: iso(a.completedAt),
        overdue: isOverdue(a, now),
        owner: members.get(a.ownerId) as MemberRef,
        assignedBy: members.get(a.assignedBy ?? '') ?? null,
        customers: a.links
          .map((l) => customers.get(l.partyId ?? ''))
          .filter((c): c is CustomerRef => c !== undefined),
        leads: a.links
          .map((l) => leads.get(l.leadId ?? ''))
          .filter((c): c is LeadRef => c !== undefined),
        opportunities: a.links
          .map((l) => opportunities.get(l.opportunityId ?? ''))
          .filter((c): c is OpportunityRef => c !== undefined),
        participantCount: a._count.participants,
        recurring: a.recurrenceId !== null,
        createdAt: a.createdAt.toISOString(),
        version: a.version,
        can: {
          edit: this.access.allows(ctx, 'activities.edit', subject),
          delete: this.access.canDelete(ctx, subject),
          assign: this.access.allows(ctx, 'activities.assign', subject),
        },
      };
    });
  }

  async details(tx: Tx, ctx: AccessContext, rows: DetailModel[]): Promise<ActivityDto[]> {
    const base = await this.rows(tx, ctx, rows);
    const members = await this.lookups.memberRefs(
      tx,
      rows.flatMap((a) => [a.createdBy, a.completedBy, ...a.participants.map((p) => p.memberId)]),
    );
    const people = await this.parties.refs(
      tx,
      ctx,
      rows.flatMap((a) => a.participants.map((p) => p.personId)),
    );
    const emailIds = rows.flatMap((a) => (a.emailMessageId ? [a.emailMessageId] : []));
    const threads = new Map(
      emailIds.length === 0
        ? []
        : (
            await tx.emailMessage.findMany({
              where: { id: { in: emailIds } },
              select: { id: true, threadId: true },
            })
          ).map((m) => [m.id, m.threadId]),
    );
    return rows.map((a, i) => ({
      ...(base[i] as ActivityRow),
      description: a.description as RichTextNode | null,
      participants: a.participants.map((p) => ({
        id: p.id,
        member: members.get(p.memberId ?? '') ?? null,
        person: people.get(p.personId ?? '') ?? null,
        email: p.email,
      })),
      reminders: a.reminders.filter((r) => r.memberId === a.ownerId).map((r) => r.minutesBefore),
      recurrence: a.recurrence ? fromRRule(a.recurrence) : null,
      createdBy: members.get(a.createdBy ?? '') ?? null,
      completedBy: members.get(a.completedBy ?? '') ?? null,
      updatedAt: a.updatedAt.toISOString(),
      emailThreadId: threads.get(a.emailMessageId ?? '') ?? null,
    }));
  }

  /** Detalle de las actividades que quien consulta puede ver. */
  async byIds(tx: Tx, ctx: AccessContext, ids: string[]): Promise<Map<string, ActivityDto>> {
    if (ids.length === 0 || !this.access.has(ctx, 'activities.view')) return new Map();
    const rows = await tx.activity.findMany({
      where: { AND: [this.access.where(ctx), { id: { in: ids }, deletedAt: null }] },
      include: DETAIL_INCLUDE,
    });
    return new Map((await this.details(tx, ctx, rows)).map((a) => [a.id, a]));
  }

  /** Lo que muestra una notificación. */
  async subjects(tx: Tx, ctx: AccessContext, ids: string[]) {
    if (ids.length === 0 || !this.access.has(ctx, 'activities.view')) return new Map();
    const rows = await tx.activity.findMany({
      where: { AND: [this.access.where(ctx), { id: { in: ids }, deletedAt: null }] },
      include: ROW_INCLUDE,
    });
    const items = await this.rows(tx, ctx, rows);
    return new Map(
      items.map((a, i) => [
        a.id,
        {
          kind: 'activity' as const,
          id: a.id,
          title: a.subject,
          at: iso(mainTime(rows[i] as RowModel)),
          allDay: a.allDay,
          timezone: a.timezone,
          customer: a.customers[0] ?? null,
          lead: a.leads[0] ?? null,
        },
      ]),
    );
  }
}
