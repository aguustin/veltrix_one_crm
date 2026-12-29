import type { Metric } from '@crm/contracts';
import type { Prisma } from '@crm/db';
import { addDays } from '@crm/shared';
import { median } from '../sales/stage-flow';
import { metric, notFilterable, ratio, unsupported } from './metric';
import type { Range } from './period';
import { drill, type ReportContext } from './report-context';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
/** K32: desglose de las que vencen en 7 días. */
const EXPIRING_DAYS = 7;

/** K31–K35 (docs/indicadores.md §3.4). Responsable y equipo actuales; pipeline de la oportunidad. */
export class ProposalMetrics {
  constructor(private readonly rc: ReportContext) {}

  base(): Prisma.ProposalWhereInput {
    const f = this.rc.filters;
    return {
      AND: [
        this.rc.where.proposal,
        ...(f.ownerId ? [{ ownerId: f.ownerId }] : []),
        ...(f.teamId ? [{ teamId: f.teamId }] : []),
        ...(f.pipelineId ? [{ opportunity: { pipelineId: f.pipelineId } }] : []),
      ],
    };
  }

  /** K31: primer envío en el período, con el total en base de la versión enviada entonces. */
  async k31(): Promise<Metric> {
    if (unsupported(this.rc.filters, 'proposals')) return notFilterable('K31', 'count', 'up');
    const compute = async (r: Range) => {
      const rows = await this.rc.tx.proposal.findMany({
        where: { AND: [this.base(), { firstSentAt: { gte: r.start, lt: r.end } }] },
        select: {
          firstSentAt: true,
          versions: {
            where: { sentAt: { not: null } },
            orderBy: { sentAt: 'asc' },
            take: 1,
            select: { totalBase: true },
          },
        },
      });
      let amount = 0;
      let excluded = 0;
      for (const p of rows) {
        const total = p.versions[0]?.totalBase;
        if (total === null || total === undefined) excluded += 1;
        else amount += Number(total);
      }
      return { count: rows.length, amount, excluded };
    };
    const { current, compare } = this.rc.periods;
    const now = await compute(current);
    const before = compare ? await compute(compare) : undefined;
    return metric('K31', 'count', 'up', {
      value: now.count,
      ...(before ? { previous: before.count } : {}),
      excluded: now.excluded,
      drill: drill(this.rc, '/proposals', 'all', []),
      detail: { amount: Math.round(now.amount * 100) / 100 },
    });
  }

  /** K32: enviadas sin respuesta, con el total de la versión actual. */
  async k32(): Promise<Metric> {
    if (unsupported(this.rc.filters, 'proposals')) return notFilterable('K32', 'count', 'neutral');
    const rows = await this.rc.tx.proposal.findMany({
      where: { AND: [this.base(), { status: 'sent' }] },
      select: { totalBase: true, validUntil: true },
    });
    const limit = new Date(`${addDays(this.rc.periods.today, EXPIRING_DAYS)}T00:00:00Z`);
    let amount = 0;
    let excluded = 0;
    for (const p of rows) {
      if (p.totalBase === null) excluded += 1;
      else amount += Number(p.totalBase);
    }
    return metric('K32', 'count', 'neutral', {
      value: rows.length,
      notes: ['live'],
      excluded,
      drill: drill(this.rc, '/proposals', 'sent', []),
      detail: {
        amount: Math.round(amount * 100) / 100,
        expiring: rows.filter((p) => p.validUntil <= limit).length,
      },
    });
  }

  /** K33: aceptadas / (aceptadas + rechazadas + vencidas), por fecha de decisión o de vencimiento. */
  async k33(): Promise<Metric> {
    if (unsupported(this.rc.filters, 'proposals')) return notFilterable('K33', 'rate', 'up');
    const compute = async (r: Range) => {
      const [decided, expired] = await Promise.all([
        this.rc.tx.proposal.groupBy({
          by: ['status'],
          where: {
            AND: [
              this.base(),
              { status: { in: ['accepted', 'declined'] }, decidedAt: { gte: r.start, lt: r.end } },
            ],
          },
          _count: { _all: true },
        }),
        this.rc.tx.proposal.count({
          where: {
            AND: [
              this.base(),
              {
                status: 'expired',
                validUntil: {
                  gte: new Date(`${r.from}T00:00:00Z`),
                  lte: new Date(`${r.to}T00:00:00Z`),
                },
              },
            ],
          },
        }),
      ]);
      const accepted = decided.find((d) => d.status === 'accepted')?._count._all ?? 0;
      const declined = decided.find((d) => d.status === 'declined')?._count._all ?? 0;
      const den = accepted + declined + expired;
      return { value: ratio(accepted, den), sample: den };
    };
    const { current, compare } = this.rc.periods;
    const now = await compute(current);
    const before = compare ? await compute(compare) : undefined;
    return metric('K33', 'rate', 'up', {
      ...now,
      ...(before ? { previous: before.value } : {}),
      drill: drill(this.rc, '/proposals', 'closed', []),
    });
  }

  /** K34: versiones esperando aprobación; `mine`: las que esperan la decisión del usuario. */
  async k34(mine: boolean): Promise<Metric> {
    const rows = await this.rc.tx.proposalApproval.findMany({
      where: mine
        ? {
            approverMemberId: this.rc.ctx?.memberId ?? '',
            status: 'pending',
            proposalVersion: { status: 'pending_approval', proposal: { deletedAt: null } },
          }
        : {
            status: 'pending',
            proposalVersion: { status: 'pending_approval', proposal: this.base() },
          },
      select: { requestedAt: true, versionId: true },
    });
    const versions = new Set(rows.map((r) => r.versionId));
    const oldest = rows.reduce<Date | null>(
      (a, r) => (a === null || r.requestedAt < a ? r.requestedAt : a),
      null,
    );
    return metric('K34', 'count', 'down', {
      value: versions.size,
      notes: ['live'],
      drill: { path: '/proposals', tab: 'pending_approval', filters: [] },
      detail: {
        oldestDays:
          oldest === null
            ? null
            : Math.floor((this.rc.periods.now.getTime() - oldest.getTime()) / DAY_MS),
      },
    });
  }

  /** K35: horas entre el pedido y la decisión de cada paso decidido en el período. */
  async k35(): Promise<Metric> {
    if (unsupported(this.rc.filters, 'proposals')) return notFilterable('K35', 'hours', 'down');
    const compute = async (r: Range) => {
      const rows = await this.rc.tx.proposalApproval.findMany({
        where: {
          decidedAt: { gte: r.start, lt: r.end },
          proposalVersion: { proposal: this.base() },
        },
        select: { requestedAt: true, decidedAt: true },
      });
      const hours = rows.map((a) =>
        Math.round(((a.decidedAt as Date).getTime() - a.requestedAt.getTime()) / HOUR_MS),
      );
      return {
        value: median(hours),
        sample: hours.length,
        average: hours.length ? Math.round(hours.reduce((a, b) => a + b, 0) / hours.length) : null,
      };
    };
    const { current, compare } = this.rc.periods;
    const now = await compute(current);
    const before = compare ? await compute(compare) : undefined;
    return metric('K35', 'hours', 'down', {
      value: now.value,
      sample: now.sample,
      ...(before ? { previous: before.value } : {}),
      detail: { average: now.average },
    });
  }
}
