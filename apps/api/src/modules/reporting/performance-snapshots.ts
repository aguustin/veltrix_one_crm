import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma, type DealType } from '@crm/db';
import { addDays, localDate, newId, startOfDay, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { TenantDb } from '../../core/db/tenant-db';
import type { Tx } from '../../core/db/prisma.service';
import { closedBase, dayDate, rateTable } from '../sales/money';
import { probabilityOf } from '../sales/opportunity-reader';
import { buildPeriods } from '../sales/sales-analytics.service';
import { progressOf } from './goal-progress';
import { GoalsService, targetInBase } from './goals.service';
import { ReportContexts } from './report-contexts';

const Decimal = Prisma.Decimal;
type Decimal = Prisma.Decimal;

/**
 * Snapshots de E12, tomados junto con el de pipeline: pronóstico del mes y del trimestre en curso
 * (ForecastSnapshot) y avance de cada objetivo vigente (GoalProgressSnapshot), al cierre del día.
 * También crea el objetivo siguiente de las series recurrentes.
 */
@Injectable()
export class PerformanceSnapshots {
  private readonly logger = new Logger(PerformanceSnapshots.name);

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly contexts: ReportContexts,
    private readonly goals: GoalsService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * Si el snapshot de pipeline de ayer ya se tomó, toma los de pronóstico y objetivos de ese día.
   * Un día que no tuvo snapshot de pipeline tampoco tiene estos (R-PER).
   */
  async takePending(organizationId: string): Promise<void> {
    const day = await this.tenantDb.run(
      async (tx) => {
        const { timezone } = await tx.orgSettings.findFirstOrThrow({ select: { timezone: true } });
        const yesterday = addDays(localDate(this.clock.now(), timezone), -1);
        const run = await tx.pipelineSnapshotRun.findFirst({
          where: { snapshotDate: dayDate(yesterday) },
        });
        return run ? yesterday : null;
      },
      { organizationId },
    );
    if (day) await this.take(organizationId, day);
  }

  /** Pronóstico y objetivos al cierre de `day`. Idempotente: lo ya tomado no se repite. */
  take(organizationId: string, day: string): Promise<void> {
    return this.tenantDb.run(
      async (tx) => {
        await this.forecast(tx, organizationId, day);
        await this.goalProgress(tx, organizationId, day);
      },
      { organizationId, timeoutMs: 120_000 },
    );
  }

  /** Crea el período siguiente de cada serie recurrente cuyo período ya terminó. */
  recur(organizationId: string): Promise<number> {
    return this.tenantDb.run(
      async (tx) => {
        const { timezone } = await tx.orgSettings.findFirstOrThrow({ select: { timezone: true } });
        const today = localDate(this.clock.now(), timezone);
        const due = await tx.goal.findMany({
          where: { recurring: true, deletedAt: null, periodEnd: { lt: dayDate(today) } },
          take: 500,
        });
        let created = 0;
        for (const g of due) {
          const next = await this.goals.nextPeriod(tx, g);
          // Un miembro o equipo inactivo corta la serie.
          const alive = g.ownerId
            ? await tx.member.count({ where: { id: g.ownerId, status: 'active' } })
            : await tx.team.count({ where: { id: g.teamId as string, isActive: true } });
          await tx.goal.update({ where: { id: g.id }, data: { recurring: false } });
          if (!alive) continue;
          const now = this.clock.now();
          const inserted = await tx.$executeRaw`
            INSERT INTO goal (id, organization_id, name, metric, period_type, period_start, period_end,
              target_value, currency, owner_id, team_id, team_attribution, filters, recurring, series_id,
              created_by, version, created_at, updated_at, updated_by)
            VALUES (${newId()}::uuid, ${organizationId}::uuid, ${g.name}, ${g.metric}::goal_metric,
              ${g.periodType}::goal_period_type, ${next.start}::date, ${next.end}::date, ${g.targetValue},
              ${g.currency}, ${g.ownerId}::uuid, ${g.teamId}::uuid,
              ${g.teamAttribution}::goal_team_attribution, ${JSON.stringify(g.filters ?? {})}::jsonb, true,
              ${g.seriesId ?? g.id}::uuid, ${g.createdBy}::uuid, 1, ${now}, ${now}, ${g.createdBy}::uuid)
            ON CONFLICT DO NOTHING`;
          created += inserted;
        }
        return created;
      },
      { organizationId, timeoutMs: 60_000 },
    );
  }

  private async forecast(tx: Tx, organizationId: string, day: string) {
    const date = dayDate(day);
    if (await tx.forecastSnapshot.count({ where: { snapshotDate: date } })) return;
    const { timezone, fiscalYearStartMonth } = await tx.orgSettings.findFirstOrThrow({
      select: { timezone: true, fiscalYearStartMonth: true },
    });
    const rates = await rateTable(tx, day);
    const until = startOfDay(day, timezone, 1);
    type Cell = {
      ownerId: string;
      teamId: string | null;
      pipelineId: string;
      dealType: DealType;
      won: Decimal;
      commit: Decimal;
      weighted: Decimal;
      pipeline: Decimal;
    };
    const rows: (Cell & { periodType: string; periodStart: Date })[] = [];
    for (const type of ['month', 'quarter'] as const) {
      const p = buildPeriods(day, type, 1, fiscalYearStartMonth)[0] as {
        start: string;
        end: string;
      };
      const cells = new Map<string, Cell>();
      const cellOf = (
        ownerId: string,
        teamId: string | null,
        pipelineId: string,
        dealType: DealType,
      ) => {
        const key = [ownerId, teamId ?? '', pipelineId, dealType].join('|');
        let c = cells.get(key);
        if (!c) {
          c = {
            ownerId,
            teamId,
            pipelineId,
            dealType,
            won: new Decimal(0),
            commit: new Decimal(0),
            weighted: new Decimal(0),
            pipeline: new Decimal(0),
          };
          cells.set(key, c);
        }
        return c;
      };
      // K04 hasta ese día, atribuido al cierre (V01); demostración fuera (R-EXC).
      const won = await tx.opportunity.findMany({
        where: {
          status: 'won',
          deletedAt: null,
          isDemo: false,
          closedAt: { gte: startOfDay(p.start, timezone), lt: until },
        },
        select: {
          amount: true,
          currency: true,
          amountBase: true,
          ownerId: true,
          ownerAtCloseId: true,
          teamAtCloseId: true,
          pipelineId: true,
          dealType: true,
        },
      });
      for (const o of won) {
        const base = closedBase(o, rates);
        if (base === null) continue;
        const c = cellOf(o.ownerAtCloseId ?? o.ownerId, o.teamAtCloseId, o.pipelineId, o.dealType);
        c.won = c.won.add(base);
        c.weighted = c.weighted.add(base);
      }
      const open = await tx.opportunity.findMany({
        where: {
          status: 'open',
          deletedAt: null,
          isDemo: false,
          expectedCloseDate: { gte: dayDate(p.start), lte: dayDate(p.end) },
        },
        select: {
          amount: true,
          currency: true,
          ownerId: true,
          teamId: true,
          pipelineId: true,
          dealType: true,
          expectedCloseDate: true,
          probabilityOverride: true,
          stage: { select: { probability: true, isCommit: true } },
        },
      });
      for (const o of open) {
        if (o.amount === null) continue;
        const v = rates.value(o.amount, o.currency).value;
        if (v === null) continue;
        const c = cellOf(o.ownerId, o.teamId, o.pipelineId, o.dealType);
        c.pipeline = c.pipeline.add(v);
        if (o.stage.isCommit) c.commit = c.commit.add(v);
        // K17: sólo lo que estima cerrar desde ese día (los cierres vencidos no se proyectan, K18).
        if ((o.expectedCloseDate as Date).toISOString().slice(0, 10) >= day) {
          c.weighted = c.weighted.add(v.mul(probabilityOf(o)).div(100).toDecimalPlaces(2));
        }
      }
      for (const c of cells.values()) {
        rows.push({ ...c, periodType: type, periodStart: dayDate(p.start) });
      }
    }
    if (rows.length === 0) return;
    await tx.forecastSnapshot.createMany({
      data: rows.map((r) => ({
        id: newId(),
        organizationId,
        snapshotDate: date,
        periodType: r.periodType,
        periodStart: r.periodStart,
        ownerId: r.ownerId,
        teamId: r.teamId,
        pipelineId: r.pipelineId,
        dealType: r.dealType,
        wonBase: r.won,
        commitBase: r.commit,
        weightedBase: r.weighted,
        pipelineBase: r.pipeline,
      })),
    });
  }

  private async goalProgress(tx: Tx, organizationId: string, day: string) {
    const date = dayDate(day);
    const goals = await tx.goal.findMany({
      where: {
        deletedAt: null,
        periodStart: { lte: date },
        periodEnd: { gte: date },
        snapshots: { none: { snapshotDate: date } },
      },
    });
    if (goals.length === 0) return;
    // El acumulado al cierre del día, sobre toda la organización.
    const make = await this.contexts.factory(tx, null);
    const data: Prisma.GoalProgressSnapshotCreateManyInput[] = [];
    for (const g of goals) {
      try {
        const members = g.teamId
          ? (await tx.teamMembership.findMany({ where: { teamId: g.teamId } })).map(
              (m) => m.memberId,
            )
          : [];
        const target = await targetInBase(tx, g);
        const p = await progressOf(g, target, day, members, make, { forecast: false });
        if (p.actual === null) continue;
        data.push({
          id: newId(),
          organizationId,
          goalId: g.id,
          snapshotDate: date,
          actualValue: new Decimal(p.actual.toFixed(2)),
          expectedValue: new Decimal((p.expected ?? 0).toFixed(2)),
        });
      } catch (error) {
        this.logger.error({ goalId: g.id, error }, 'avance de objetivo fallido');
      }
    }
    if (data.length) await tx.goalProgressSnapshot.createMany({ data, skipDuplicates: true });
  }
}
