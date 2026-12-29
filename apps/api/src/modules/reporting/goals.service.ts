import { Inject, Injectable } from '@nestjs/common';
import {
  AMOUNT_GOAL_METRICS,
  ErrorCode,
  GOAL_FILTERS,
  GOAL_INDICATOR,
  type CreateGoalSchema,
  type Goal as GoalDto,
  type GoalDetail,
  type GoalList,
  type GoalListQuery,
  type GoalMetric,
  type GoalPeriodType,
  type UpdateGoalSchema,
} from '@crm/contracts';
import { Prisma, type Goal } from '@crm/db';
import { addDays, daysBetween, localDate, newId, type Clock } from '@crm/shared';
import type { z } from 'zod';
import { CLOCK } from '../../core/clock/clock';
import { requestContext } from '../../core/context/request-context';
import type { Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { AccessService, type AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { invalid } from '../customers/party-writer';
import { LookupsService } from '../customization/lookups.service';
import { dayDate, rateTable } from '../sales/money';
import { buildPeriods } from '../sales/sales-analytics.service';
import { progressOf, type ContextFactory } from './goal-progress';
import { ReportContexts } from './report-contexts';
import { scopeLabel } from './report-context';

type CreateGoal = z.output<typeof CreateGoalSchema>;
type UpdateGoal = z.output<typeof UpdateGoalSchema>;

const orgId = () => requestContext.require().organizationId as string;
const day = (d: Date) => d.toISOString().slice(0, 10);
const MAX_CUSTOM_DAYS = 366;
const MAX_RECORDS = 500;

/** Objetivos (M09): alta, edición, avance (K36–K38) y detalle. */
@Injectable()
export class GoalsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly lookups: LookupsService,
    private readonly contexts: ReportContexts,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  list(query: GoalListQuery): Promise<GoalList> {
    const ctx = this.access.current();
    return this.tenantDb.run(
      async (tx) => {
        const today = await this.today(tx);
        const from = query.from ?? today;
        const to = query.to ?? from;
        const goals = await tx.goal.findMany({
          where: {
            AND: [
              this.access.predicate(ctx, 'goals.view') as Prisma.GoalWhereInput,
              {
                deletedAt: null,
                periodStart: { lte: dayDate(to) },
                periodEnd: { gte: dayDate(from) },
                ...(query.ownerId ? { ownerId: query.ownerId } : {}),
                ...(query.teamId ? { teamId: query.teamId } : {}),
                ...(query.metric ? { metric: query.metric } : {}),
              },
            ],
          },
          orderBy: [{ periodStart: 'desc' }, { name: 'asc' }],
          take: 200,
        });
        const make = await this.contexts.factory(tx, ctx);
        const items: GoalDto[] = [];
        for (const g of goals) items.push((await this.compute(tx, ctx, g, today, make)).dto);
        const { baseCurrency } = await rateTable(tx, today);
        return { baseCurrency, scope: scopeLabel(ctx), items };
      },
      { timeoutMs: 30_000 },
    );
  }

  get(id: string): Promise<GoalDetail> {
    const ctx = this.access.current();
    return this.tenantDb.run(
      async (tx) => {
        const goal = await this.load(tx, ctx, id, 'goals.view');
        const today = await this.today(tx);
        const make = await this.contexts.factory(tx, ctx);
        const { dto, members, progress } = await this.compute(tx, ctx, goal, today, make);
        const snapshots = await tx.goalProgressSnapshot.findMany({
          where: { goalId: goal.id },
          orderBy: { snapshotDate: 'asc' },
        });
        const evolution = snapshots.map((s) => ({
          day: day(s.snapshotDate),
          actual: Number(s.actualValue),
          expected: Number(s.expectedValue),
        }));
        if (!dto.upcoming && dto.actual !== null && today <= dto.periodEnd) {
          evolution.push({ day: today, actual: dto.actual, expected: dto.expected ?? 0 });
        }
        // Aporte por miembro: con `members` sale del propio cálculo; con `record_team`, filtrando
        // además por responsable. Lo que suman responsables fuera del equipo queda en `others`.
        const contribution: GoalDetail['contribution'] = [];
        let others: number | null = null;
        if (goal.teamId && !dto.upcoming) {
          const refs = await this.lookups.memberRefs(tx, members);
          let sum = 0;
          for (const m of members) {
            let value: number | null;
            if (goal.teamAttribution === 'members') value = progress.byMember.get(m) ?? null;
            else {
              const p = await progressOf(goal, null, today, [], (f) => make({ ...f, ownerId: m }), {
                forecast: false,
              });
              value = p.actual;
            }
            if (value !== null) sum += value;
            const ref = refs.get(m);
            contribution.push({
              id: m,
              name: ref?.name ?? '',
              active: ref?.isActive ?? false,
              actual: value,
            });
          }
          if (goal.teamAttribution === 'record_team' && dto.actual !== null) {
            others = Math.round((dto.actual - sum) * 100) / 100;
          }
        }
        const opps = ['won_amount', 'won_count', 'new_opportunities'].includes(goal.metric);
        const rows = opps ? progress.records : [];
        const { timezone } = await tx.orgSettings.findFirstOrThrow({ select: { timezone: true } });
        const records = rows.slice(0, MAX_RECORDS).map((o) => ({
          id: o.id,
          name: o.name,
          value:
            goal.metric === 'won_amount'
              ? o.amount === null || o.amountBase === null
                ? null
                : Number(o.amountBase)
              : 1,
          day: localDate(
            goal.metric === 'new_opportunities' ? o.createdAt : (o.closedAt as Date),
            timezone,
          ),
        }));
        return {
          ...dto,
          evolution,
          contribution,
          others,
          records,
          recordsTruncated: rows.length > MAX_RECORDS,
        };
      },
      { timeoutMs: 30_000 },
    );
  }

  /** Crea uno o varios objetivos (uno por miembro, o el del equipo). */
  create(input: CreateGoal): Promise<GoalDto[]> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const today = await this.today(tx);
      const period = await this.periodOf(tx, input.periodType, input.periodStart, input.periodEnd);
      this.validate(
        input.metric,
        input.periodType,
        input.currency ?? null,
        input.filters,
        input.recurring,
      );
      await this.checkReferences(tx, input.filters);
      const targets =
        input.assignee.type === 'member'
          ? input.assignee.members.map((m) => ({
              ownerId: m.memberId,
              teamId: null,
              target: m.target ?? input.target,
            }))
          : [{ ownerId: null, teamId: input.assignee.teamId, target: input.target }];
      if (new Set(targets.map((t) => t.ownerId ?? t.teamId)).size !== targets.length) {
        throw invalid('assignee', 'duplicate');
      }
      for (const t of targets) {
        this.access.assert(ctx, 'goals.create', { ownerId: t.ownerId, teamId: t.teamId });
        if (t.ownerId) {
          const m = await tx.member.findFirst({ where: { id: t.ownerId, status: 'active' } });
          if (!m) throw invalid('assignee', 'not_found');
        } else {
          const team = await tx.team.findFirst({
            where: { id: t.teamId as string, isActive: true },
          });
          if (!team) throw invalid('assignee', 'not_found');
        }
      }
      const now = this.clock.now();
      const created: Goal[] = [];
      for (const t of targets) {
        const id = newId();
        const goal = await tx.goal.create({
          data: {
            id,
            organizationId: orgId(),
            name: input.name,
            metric: input.metric,
            periodType: input.periodType,
            periodStart: dayDate(period.start),
            periodEnd: dayDate(period.end),
            targetValue: new Prisma.Decimal(t.target),
            currency: input.currency ?? null,
            ownerId: t.ownerId,
            teamId: t.teamId,
            teamAttribution: input.assignee.type === 'team' ? input.assignee.attribution : null,
            filters: input.filters as Prisma.InputJsonObject,
            recurring: input.recurring,
            seriesId: input.recurring ? id : null,
            createdBy: ctx.memberId,
            createdAt: now,
            updatedAt: now,
            updatedBy: ctx.memberId,
          },
        });
        await this.audit.record(tx, {
          category: 'data',
          action: 'goal.created',
          entityType: 'goal',
          entityId: id,
          changes: { target: { from: null, to: t.target } },
          context: { metric: input.metric, periodStart: period.start, periodEnd: period.end },
        });
        created.push(goal);
      }
      const make = await this.contexts.factory(tx, ctx);
      const out: GoalDto[] = [];
      for (const g of created) out.push((await this.compute(tx, ctx, g, today, make)).dto);
      return out;
    });
  }

  update(id: string, input: UpdateGoal): Promise<GoalDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const goal = await this.load(tx, ctx, id, 'goals.edit');
      if (goal.version !== input.version) throw new AppError(ErrorCode.versionConflict);
      const currency = input.currency === undefined ? goal.currency : input.currency;
      this.validate(goal.metric, goal.periodType, currency, input.filters, input.recurring);
      await this.checkReferences(tx, input.filters);
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      if (goal.name !== input.name) changes.name = { from: goal.name, to: input.name };
      if (!goal.targetValue.equals(new Prisma.Decimal(input.target))) {
        changes.target = { from: goal.targetValue.toFixed(2), to: input.target };
      }
      if (goal.currency !== currency) changes.currency = { from: goal.currency, to: currency };
      if (goal.recurring !== input.recurring) {
        changes.recurring = { from: goal.recurring, to: input.recurring };
      }
      const updated = await tx.goal.update({
        where: { id },
        data: {
          name: input.name,
          targetValue: new Prisma.Decimal(input.target),
          currency,
          filters: input.filters as Prisma.InputJsonObject,
          recurring: input.recurring,
          seriesId: input.recurring ? (goal.seriesId ?? goal.id) : goal.seriesId,
          version: { increment: 1 },
          updatedBy: ctx.memberId,
        },
      });
      await this.audit.record(tx, {
        category: 'data',
        action: 'goal.updated',
        entityType: 'goal',
        entityId: id,
        changes: changes as Prisma.InputJsonObject,
      });
      const make = await this.contexts.factory(tx, ctx);
      return (await this.compute(tx, ctx, updated, await this.today(tx), make)).dto;
    });
  }

  delete(id: string): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.load(tx, ctx, id, 'goals.delete');
      await tx.goal.update({
        where: { id },
        data: { deletedAt: this.clock.now(), recurring: false, updatedBy: ctx.memberId },
      });
      await this.audit.record(tx, {
        category: 'data',
        action: 'goal.deleted',
        entityType: 'goal',
        entityId: id,
      });
    });
  }

  // ── Cálculo ──────────────────────────────────────────────────
  private async compute(
    tx: Tx,
    ctx: AccessContext | null,
    goal: Goal,
    today: string,
    make: ContextFactory,
  ) {
    const members =
      goal.teamId === null
        ? []
        : (
            await tx.teamMembership.findMany({
              where: { teamId: goal.teamId },
              select: { memberId: true },
            })
          ).map((m) => m.memberId);
    const targetBase = await targetInBase(tx, goal);
    const progress = await progressOf(goal, targetBase, today, members, make, { forecast: true });
    const assignee = goal.ownerId
      ? await this.lookups.memberRefs(tx, [goal.ownerId]).then((r) => {
          const m = r.get(goal.ownerId as string);
          return {
            type: 'member' as const,
            id: goal.ownerId as string,
            name: m?.name ?? '',
            active: m?.isActive ?? false,
          };
        })
      : await tx.team.findFirst({ where: { id: goal.teamId as string } }).then((t) => ({
          type: 'team' as const,
          id: goal.teamId as string,
          name: t?.name ?? '',
          active: t?.isActive ?? false,
        }));
    const record = { ownerId: goal.ownerId, teamId: goal.teamId };
    const dto: GoalDto = {
      id: goal.id,
      name: goal.name,
      metric: goal.metric,
      indicator: GOAL_INDICATOR[goal.metric],
      unit: AMOUNT_GOAL_METRICS.includes(goal.metric) ? 'amount' : 'count',
      periodType: goal.periodType,
      periodStart: day(goal.periodStart),
      periodEnd: day(goal.periodEnd),
      target: goal.targetValue.toFixed(2),
      currency: goal.currency,
      targetBase,
      assignee,
      teamAttribution: goal.teamAttribution,
      filters: (goal.filters ?? {}) as GoalDto['filters'],
      recurring: goal.recurring,
      actual: progress.actual,
      expected: progress.expected,
      progress: progress.progress,
      status: progress.status,
      projection: progress.projection,
      excluded: progress.excluded,
      drill: progress.drill,
      upcoming: progress.upcoming,
      canEdit: ctx ? this.access.allows(ctx, 'goals.edit', record) : false,
      canDelete: ctx ? this.access.allows(ctx, 'goals.delete', record) : false,
      version: goal.version,
    };
    return { dto, members, progress };
  }

  private async load(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    permission: 'goals.view' | 'goals.edit' | 'goals.delete',
  ): Promise<Goal> {
    const goal = await tx.goal.findFirst({ where: { id, deletedAt: null } });
    if (!goal) throw new AppError(ErrorCode.notFound);
    this.access.assert(ctx, permission, { ownerId: goal.ownerId, teamId: goal.teamId });
    return goal;
  }

  private validate(
    metric: GoalMetric,
    periodType: GoalPeriodType,
    currency: string | null,
    filters: Record<string, unknown>,
    recurring: boolean,
  ) {
    const allowed = GOAL_FILTERS[metric] as readonly string[];
    for (const [k, v] of Object.entries(filters)) {
      if (v !== undefined && !allowed.includes(k)) throw invalid(`filters.${k}`, 'unsupported');
    }
    if (currency && !AMOUNT_GOAL_METRICS.includes(metric)) throw invalid('currency', 'unsupported');
    if (recurring && periodType === 'custom') throw invalid('recurring', 'unsupported');
  }

  private async checkReferences(tx: Tx, filters: { pipelineId?: string | undefined }) {
    if (filters.pipelineId && !(await tx.pipeline.count({ where: { id: filters.pipelineId } }))) {
      throw invalid('filters.pipelineId', 'not_found');
    }
  }

  private async today(tx: Tx): Promise<string> {
    const { timezone } = await tx.orgSettings.findFirstOrThrow({ select: { timezone: true } });
    return localDate(this.clock.now(), timezone);
  }

  /** Período del objetivo: mes o trimestre fiscal que contiene el día, año calendario o personalizado. */
  async periodOf(
    tx: Tx,
    type: GoalPeriodType,
    start: string,
    end?: string,
  ): Promise<{ start: string; end: string }> {
    if (type === 'custom') {
      if (!end) throw invalid('periodEnd', 'required');
      if (end < start) throw invalid('periodEnd', 'after_to');
      if (daysBetween(start, end) + 1 > MAX_CUSTOM_DAYS) throw invalid('periodEnd', 'too_long');
      return { start, end };
    }
    if (type === 'year') {
      const y = start.slice(0, 4);
      return { start: `${y}-01-01`, end: `${y}-12-31` };
    }
    const { fiscalYearStartMonth } = await tx.orgSettings.findFirstOrThrow({
      select: { fiscalYearStartMonth: true },
    });
    const p = buildPeriods(start, type, 1, fiscalYearStartMonth)[0] as {
      start: string;
      end: string;
    };
    return { start: p.start, end: p.end };
  }

  /** Período siguiente de una serie recurrente. */
  async nextPeriod(tx: Tx, goal: Goal): Promise<{ start: string; end: string }> {
    return this.periodOf(tx, goal.periodType, addDays(day(goal.periodEnd), 1));
  }
}

/** Meta en la moneda base: con otra moneda, a la tasa del inicio del período (D09). */
export async function targetInBase(tx: Tx, goal: Goal): Promise<number | null> {
  if (!goal.currency) return Number(goal.targetValue);
  const v = (await rateTable(tx, day(goal.periodStart))).value(
    goal.targetValue,
    goal.currency,
  ).value;
  return v === null ? null : Number(v);
}
