import type { Drill, FilterCondition, ReportFilters } from '@crm/contracts';
import type { Prisma } from '@crm/db';
import type { Tx } from '../../core/db/prisma.service';
import type { AccessContext, AccessService } from '../access/access.service';
import type { ActivityAccess } from '../activities/activity-access';
import type { PartyAccess } from '../customers/party-access';
import type { LeadAccess } from '../leads/lead-access';
import type { ProposalAccess } from '../proposals/proposal-access';
import { rateTable, type RateTable } from '../sales/money';
import type { OpportunityAccess } from '../sales/opportunity-access';
import { buildPeriods, type Periods, type Range } from './period';

export interface Accessors {
  access: AccessService;
  opportunities: OpportunityAccess;
  leads: LeadAccess;
  activities: ActivityAccess;
  parties: PartyAccess;
  proposals: ProposalAccess;
}

/**
 * Todo lo que un reporte necesita para calcular: período, tasas y el alcance. Cada indicador se
 * calcula sólo sobre los registros que el usuario ve (`R-ACC`): el permiso de la entidad y, además,
 * el alcance de `reports.view`.
 */
export interface ReportContext {
  tx: Tx;
  /** null: cálculo del sistema sobre toda la organización (snapshots de objetivos). */
  ctx: AccessContext | null;
  filters: ReportFilters;
  periods: Periods;
  rates: RateTable;
  /** Zona del usuario: K28 y los filtros de los listados. */
  userTimezone: string;
  /** Modo demostración: los datos de demostración cuentan (`R-EXC`). */
  demo: boolean;
  weekStart: number;
  where: {
    opportunity: Prisma.OpportunityWhereInput;
    lead: Prisma.LeadWhereInput;
    activity: Prisma.ActivityWhereInput;
    party: Prisma.PartyWhereInput;
    proposal: Prisma.ProposalWhereInput;
    /** E9: servicios contratados (y sus renovaciones). */
    service: Prisma.ContractedServiceWhereInput;
    /** Snapshots: el mismo alcance que las oportunidades (responsable y equipo). */
    snapshot: Prisma.PipelineSnapshotWhereInput;
  };
}

export async function buildContext(
  tx: Tx,
  ctx: AccessContext | null,
  filters: ReportFilters,
  accessors: Accessors | null,
  now: Date,
  userTimezone: string,
): Promise<ReportContext> {
  const org = await tx.orgSettings.findFirstOrThrow({
    select: { timezone: true, weekStart: true, demoDataAt: true },
  });
  const periods = buildPeriods(filters, org.timezone, now);
  const demo = org.demoDataAt !== null;
  const notDemo = demo ? {} : { isDemo: false };
  if (!ctx || !accessors) {
    // Sistema: sin predicado de acceso; las exclusiones globales (R-EXC) se mantienen.
    return {
      tx,
      ctx: null,
      filters,
      periods,
      rates: await rateTable(tx, periods.today),
      userTimezone,
      demo,
      weekStart: org.weekStart,
      where: {
        opportunity: { deletedAt: null, ...notDemo },
        lead: { deletedAt: null, ...notDemo },
        activity: { deletedAt: null },
        party: { deletedAt: null, mergedIntoId: null, ...notDemo },
        proposal: { deletedAt: null, opportunity: { deletedAt: null, ...notDemo } },
        service: { deletedAt: null, ...notDemo },
        snapshot: {},
      },
    };
  }
  const reports = accessors.access.predicate(ctx, 'reports.view');
  return {
    tx,
    ctx,
    filters,
    periods,
    rates: await rateTable(tx, periods.today),
    userTimezone,
    demo,
    weekStart: org.weekStart,
    where: {
      opportunity: {
        AND: [
          accessors.opportunities.where(ctx),
          reports as Prisma.OpportunityWhereInput,
          { deletedAt: null, ...notDemo },
        ],
      },
      lead: {
        AND: [
          accessors.leads.where(ctx),
          reports as Prisma.LeadWhereInput,
          { deletedAt: null, ...notDemo },
        ],
      },
      activity: {
        AND: [
          accessors.activities.where(ctx),
          reports as Prisma.ActivityWhereInput,
          { deletedAt: null },
        ],
      },
      party: {
        AND: [
          accessors.parties.where(ctx),
          reports as Prisma.PartyWhereInput,
          { deletedAt: null, mergedIntoId: null, ...notDemo },
        ],
      },
      proposal: {
        AND: [
          accessors.proposals.where(ctx),
          reports as Prisma.ProposalWhereInput,
          { deletedAt: null, opportunity: { deletedAt: null, ...notDemo } },
        ],
      },
      service: {
        AND: [
          accessors.access.predicate(ctx, 'services.view') as Prisma.ContractedServiceWhereInput,
          reports as Prisma.ContractedServiceWhereInput,
          { deletedAt: null, ...notDemo },
        ],
      },
      snapshot: {
        AND: [
          accessors.access.predicate(
            ctx,
            'opportunities.view',
          ) as Prisma.PipelineSnapshotWhereInput,
          reports as Prisma.PipelineSnapshotWhereInput,
        ],
      },
    },
  };
}

/** Alcance mostrado en la leyenda: el menor entre el de la entidad y el de `reports.view`. */
export function scopeLabel(ctx: AccessContext | null): 'own' | 'team' | 'org' {
  if (!ctx) return 'org';
  const s = ctx.permissions['reports.view'].scope;
  return s === 'org' ? 'org' : s === 'team' ? 'team' : 'own';
}

// ── Enlaces a los listados ─────────────────────────────────────
const cond = (field: string, op: FilterCondition['op'], value?: string | string[]) =>
  (value === undefined ? { field, op } : { field, op, value }) as FilterCondition;

export const between = (field: string, range: Pick<Range, 'from' | 'to'>): FilterCondition[] => [
  cond(field, 'on_or_after', range.from),
  cond(field, 'on_or_before', range.to),
];
export const eq = (field: string, value: string | string[]) => cond(field, 'eq', value);
export const empty = (field: string) => cond(field, 'empty');

/** Filtros comunes que el listado entiende. El responsable es el actual (los listados no filtran por el del cierre). */
export function commonFilters(
  rc: ReportContext,
  entity: 'opportunity' | 'lead' | 'activity' | 'proposal' | 'party',
): FilterCondition[] {
  const f = rc.filters;
  const out: FilterCondition[] = [];
  if (f.ownerId) out.push(eq('ownerId', f.ownerId));
  if (f.teamId) out.push(eq('teamId', f.teamId));
  if (entity === 'opportunity' && f.dealType) out.push(eq('dealType', f.dealType));
  if ((entity === 'opportunity' || entity === 'lead') && f.sourceId)
    out.push(eq('sourceId', f.sourceId));
  return out;
}

export function drill(
  rc: ReportContext,
  path: Drill['path'],
  tab: string | undefined,
  filters: FilterCondition[],
): Drill {
  const entity = (
    {
      '/opportunities': 'opportunity',
      '/leads': 'lead',
      '/activities': 'activity',
      '/proposals': 'proposal',
      '/customers': 'party',
      '/renewals': null,
    } as const
  )[path];
  return {
    path,
    ...(tab ? { tab } : {}),
    ...(path === '/opportunities' && rc.filters.pipelineId
      ? { pipelineId: rc.filters.pipelineId }
      : {}),
    // Los listados de propuestas y renovaciones sólo admiten pestañas.
    filters:
      entity === null || path === '/proposals' ? [] : [...commonFilters(rc, entity), ...filters],
  };
}
