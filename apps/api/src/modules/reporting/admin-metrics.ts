import type { Metric } from '@crm/contracts';
import { STALE_RATE_DAYS } from '../sales/money';
import { metric } from './metric';
import { empty, type ReportContext } from './report-context';

const DAY_MS = 86_400_000;
const ACTIVE_DAYS = 7;

/** K44, K45 y salud de la configuración (docs/indicadores.md §3.6, ux-ui.md §8). Toda la organización. */
export class AdminMetrics {
  constructor(private readonly rc: ReportContext) {}

  /** K44: con ingreso en los últimos 7 días sobre los que tienen acceso al CRM. */
  async k44(): Promise<Metric> {
    const since = new Date(this.rc.periods.now.getTime() - ACTIVE_DAYS * DAY_MS);
    const [withAccess, active] = await Promise.all([
      this.rc.tx.member.count({ where: { status: 'active' } }),
      this.rc.tx.member.count({ where: { status: 'active', lastSeenAt: { gte: since } } }),
    ]);
    return metric('K44', 'rate', 'up', {
      value: withAccess > 0 ? active / withAccess : null,
      sample: withAccess,
      notes: ['live'],
      detail: { active, withAccess },
    });
  }

  /** Registros a cargo de miembros desactivados o sin acceso al CRM. */
  private async orphaned() {
    const inactive = (
      await this.rc.tx.member.findMany({
        where: { status: { not: 'active' } },
        select: { id: true },
      })
    ).map((m) => m.id);
    if (inactive.length === 0) return { parties: 0, leads: 0, opportunities: 0 };
    const where = { ownerId: { in: inactive }, deletedAt: null };
    const [parties, leads, opportunities] = await Promise.all([
      this.rc.tx.party.count({ where: { ...where, mergedIntoId: null } }),
      this.rc.tx.lead.count({
        where: { ...where, status: { category: { in: ['open', 'qualified'] } } },
      }),
      this.rc.tx.opportunity.count({ where: { ...where, status: 'open' } }),
    ]);
    return { parties, leads, opportunities };
  }

  /** K45: registros afectados por cada regla de `R-INC`. */
  async k45(): Promise<Metric> {
    const open = { status: 'open' as const, deletedAt: null };
    const rates = this.rc.rates;
    const [withoutAmount, withoutDate, currencies, orphaned] = await Promise.all([
      this.rc.tx.opportunity.count({ where: { ...open, amount: null } }),
      this.rc.tx.opportunity.count({ where: { ...open, expectedCloseDate: null } }),
      this.rc.tx.opportunity.groupBy({
        by: ['currency'],
        where: { ...open, amount: { not: null } },
        _count: { _all: true },
      }),
      this.orphaned(),
    ]);
    let withoutRate = 0;
    let staleRate = 0;
    for (const c of currencies) {
      const v = rates.value('1', c.currency);
      if (v.missingRate) withoutRate += c._count._all;
      else if (v.staleRate) staleRate += c._count._all;
    }
    const total =
      withoutAmount +
      withoutDate +
      withoutRate +
      staleRate +
      orphaned.parties +
      orphaned.leads +
      orphaned.opportunities;
    return metric('K45', 'count', 'down', {
      value: total,
      notes: ['live'],
      drill: { path: '/opportunities', tab: 'open', filters: [empty('amount')] },
      detail: {
        withoutAmount,
        withoutDate,
        withoutRate,
        staleRate,
        staleRateDays: STALE_RATE_DAYS,
        orphanedParties: orphaned.parties,
        orphanedLeads: orphaned.leads,
        orphanedOpportunities: orphaned.opportunities,
      },
    });
  }

  /** Salud de la configuración para el administrador. */
  async health(): Promise<Record<string, number>> {
    const since = new Date(this.rc.periods.now.getTime() - 30 * DAY_MS);
    const [withoutRole, pipelines, failedImports] = await Promise.all([
      this.rc.tx.member.count({ where: { status: 'active', roleId: null } }),
      this.rc.tx.pipeline.findMany({
        where: { archivedAt: null },
        select: { id: true, _count: { select: { opportunities: { where: { deletedAt: null } } } } },
      }),
      this.rc.tx.importJob.count({
        where: {
          createdAt: { gte: since },
          OR: [
            { status: 'failed' },
            { counts: { path: ['failed'], gt: 0 } },
            { counts: { path: ['invalid'], gt: 0 } },
          ],
        },
      }),
    ]);
    const recentImports = await this.rc.tx.importJob.count({
      where: { createdAt: { gte: since } },
    });
    return {
      withoutRole,
      unusedPipelines: pipelines.filter((p) => p._count.opportunities === 0).length,
      failedImports,
      recentImports,
    };
  }
}
