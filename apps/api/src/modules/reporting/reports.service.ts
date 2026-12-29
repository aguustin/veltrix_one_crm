import { createHash } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  ADMIN_ROLE_KEY,
  BuilderDefinitionSchema,
  DomainEventType,
  ErrorCode,
  HomeLayoutSchema,
  MAX_PINNED_REPORTS,
  type BuilderDefinition,
  type RoleLayout,
  type Home,
  type HomeLayout,
  type HomeProfile,
  type HomeWidget,
  type Report,
  type ReportBlock,
  type ReportExport,
  type ReportFilters,
  type ReportRow,
  type ReportSection,
  type ReportSeries,
  type ReportTable,
} from '@crm/contracts';
import { addDays, newId, startOfDay, type Clock } from '@crm/shared';
import type { Redis } from 'ioredis';
import { CLOCK } from '../../core/clock/clock';
import { requestContext } from '../../core/context/request-context';
import type { Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { ConsumerRegistry } from '../../core/outbox/consumer-registry';
import { REDIS } from '../../core/redis/redis.module';
import { AccessService, type AccessContext } from '../access/access.service';
import { ActivityAccess } from '../activities/activity-access';
import { AuditService } from '../audit/audit.service';
import { PartyAccess } from '../customers/party-access';
import { invalid } from '../customers/party-writer';
import { AppError } from '../../core/errors/app-error';
import { writeSheet } from '../data-exchange/sheet';
import { LeadAccess } from '../leads/lead-access';
import { ProposalAccess } from '../proposals/proposal-access';
import { OpportunityAccess } from '../sales/opportunity-access';
import { stageFlow } from '../sales/stage-flow';
import { PreferencesService } from '../settings/preferences.service';
import { ActivityMetrics } from './activity-metrics';
import { AdminMetrics } from './admin-metrics';
import { Labels } from './labels';
import { LeadMetrics, loadLeads } from './lead-metrics';
import { metric } from './metric';
import {
  loadOpportunities,
  OpportunityMetrics,
  type OppRow,
  type Stock,
} from './opportunity-metrics';
import { buckets, type Range } from './period';
import { ProposalMetrics } from './proposal-metrics';
import { RenewalMetrics } from './renewal-metrics';
import { between, buildContext, drill, eq, scopeLabel, type ReportContext } from './report-context';
import { Builder } from './builder';
import { visibleReports } from './saved-reports.service';

const CACHE_SECONDS = 60;
const orgId = () => requestContext.require().organizationId as string;
const MAX_PERIOD_DAYS = 731;
const TOP = 5;

const WIDGETS: Record<HomeProfile, HomeWidget[]> = {
  seller: [
    'kpis',
    'agenda',
    'overdue',
    'stalled',
    'evolution',
    'distribution',
    'proposals',
    'leads',
    'renewals',
  ],
  supervisor: [
    'kpis',
    'agenda',
    'overdue',
    'stalled',
    'evolution',
    'distribution',
    'proposals',
    'leads',
    'renewals',
  ],
  management: [
    'kpis',
    'evolution',
    'distribution',
    'agenda',
    'overdue',
    'stalled',
    'proposals',
    'leads',
    'renewals',
  ],
  admin: ['kpis', 'health', 'agenda'],
};

/** En Reportes e Inicio el contexto siempre es de una persona. */
const who = (rc: ReportContext) => rc.ctx as AccessContext;
type LayoutItem = { id: HomeWidget; hidden: boolean; reportId?: string };

const block = (id: string, parts: Partial<Omit<ReportBlock, 'id'>> = {}): ReportBlock => ({
  id,
  metrics: parts.metrics ?? [],
  tables: parts.tables ?? [],
  series: parts.series ?? [],
});
const round2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Inicio y Reportes (M01, M10). Toda cifra sale de `reporting/*-metrics.ts`, que implementa
 * docs/indicadores.md; esta clase sólo arma las secciones.
 */
@Injectable()
export class ReportsService implements OnModuleInit {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly opportunities: OpportunityAccess,
    private readonly leads: LeadAccess,
    private readonly activities: ActivityAccess,
    private readonly parties: PartyAccess,
    private readonly proposals: ProposalAccess,
    private readonly preferences: PreferencesService,
    private readonly audit: AuditService,
    private readonly consumers: ConsumerRegistry,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    // Un cierre o una reapertura cambia lo ganado de inmediato: la caché de la organización vence.
    this.consumers.register({
      name: 'reporting.cache',
      eventTypes: [
        DomainEventType.opportunityWon,
        DomainEventType.opportunityLost,
        DomainEventType.opportunityReopened,
        DomainEventType.serviceCreated,
        DomainEventType.serviceRenewed,
        DomainEventType.serviceNotRenewed,
        DomainEventType.serviceCancelled,
        DomainEventType.renewalStarted,
      ],
      handle: async (event) => {
        await this.redis.incr(`report-gen:${event.organizationId}`);
      },
    });
  }

  // ── Entrada ──────────────────────────────────────────────────
  section(section: ReportSection, filters: ReportFilters): Promise<Report> {
    const ctx = this.access.current();
    if (section === 'performance') this.access.assert(ctx, 'reports.view_team_performance');
    return this.cached(ctx, section, filters, (rc) => this.build(section, rc));
  }

  home(filters: ReportFilters): Promise<Home> {
    const ctx = this.access.current();
    return this.cached(ctx, 'home', filters, (rc) => this.buildHome(rc));
  }

  async saveLayout(layout: HomeLayout): Promise<HomeLayout> {
    const ctx = this.access.current();
    const parsed = HomeLayoutSchema.parse(layout);
    await this.tenantDb.run(async (tx) => {
      await this.checkPinned(tx, ctx, parsed.widgets as LayoutItem[]);
      return tx.dashboardLayout.upsert({
        where: {
          organizationId_memberId: { organizationId: orgId(), memberId: ctx.memberId },
        },
        create: {
          id: newId(),
          organizationId: orgId(),
          memberId: ctx.memberId,
          widgets: parsed.widgets,
          updatedAt: this.clock.now(),
        },
        update: { widgets: parsed.widgets, updatedAt: this.clock.now() },
      });
    });
    // El tablero cambió: lo guardado en caché ya no corresponde.
    await this.redis.incr(`report-gen:${orgId()}`);
    return parsed;
  }

  /** Vuelve al tablero del rol o del perfil. */
  async resetLayout(): Promise<void> {
    const ctx = this.access.current();
    await this.tenantDb.run((tx) =>
      tx.dashboardLayout.deleteMany({ where: { memberId: ctx.memberId } }),
    );
    await this.redis.incr(`report-gen:${orgId()}`);
  }

  /** Tablero por defecto de un rol (E12): lo definen quienes administran vistas. */
  roleLayout(roleId: string): Promise<RoleLayout> {
    const ctx = this.access.current();
    this.access.assert(ctx, 'settings.views.manage');
    return this.tenantDb.run(async (tx) => {
      const { profile, available } = await this.roleProfile(tx, roleId);
      const saved = await tx.dashboardLayout.findFirst({ where: { roleId } });
      const parsed = HomeLayoutSchema.shape.widgets.safeParse(saved?.widgets ?? null);
      const pinnable = await tx.savedReport.findMany({
        where: { deletedAt: null, visibility: 'org' },
        orderBy: { name: 'asc' },
        select: { id: true, name: true },
      });
      return {
        roleId,
        profile,
        available,
        widgets: saved && parsed.success ? parsed.data : null,
        pinnable,
      };
    });
  }

  /** null quita el tablero del rol. Sólo se fijan reportes compartidos con la organización. */
  async saveRoleLayout(roleId: string, layout: HomeLayout | null): Promise<RoleLayout> {
    const ctx = this.access.current();
    this.access.assert(ctx, 'settings.views.manage');
    await this.tenantDb.run(async (tx) => {
      const { available } = await this.roleProfile(tx, roleId);
      if (layout === null) {
        await tx.dashboardLayout.deleteMany({ where: { roleId } });
      } else {
        // Lo que el perfil del rol no admite se descarta: el tablero puede salir de otro perfil.
        const widgets = (HomeLayoutSchema.parse(layout).widgets as LayoutItem[]).filter(
          (w) => w.id === 'report' || available.includes(w.id),
        );
        const parsed = { widgets };
        const ids = widgets.filter((w) => w.id === 'report').map((w) => w.reportId as string);
        if (ids.length) {
          const found = await tx.savedReport.count({
            where: { id: { in: ids }, deletedAt: null, visibility: 'org' },
          });
          if (found !== new Set(ids).size) throw invalid('widgets', 'not_shared');
        }
        const existing = await tx.dashboardLayout.findFirst({ where: { roleId } });
        if (existing) {
          await tx.dashboardLayout.update({
            where: { id: existing.id },
            data: { widgets: parsed.widgets, updatedAt: this.clock.now(), updatedBy: ctx.memberId },
          });
        } else {
          await tx.dashboardLayout.create({
            data: {
              id: newId(),
              organizationId: orgId(),
              roleId,
              widgets: parsed.widgets,
              updatedAt: this.clock.now(),
              updatedBy: ctx.memberId,
            },
          });
        }
      }
      await this.audit.record(tx, {
        category: 'administration',
        action: 'dashboard.role_layout_updated',
        entityType: 'role',
        entityId: roleId,
        context: { reset: layout === null },
      });
    });
    await this.redis.incr(`report-gen:${orgId()}`);
    return this.roleLayout(roleId);
  }

  /** Constructor acotado (E12): ejecuta una definición con el período de la pantalla. */
  builder(definition: BuilderDefinition, filters: ReportFilters): Promise<Report> {
    const ctx = this.access.current();
    this.access.assert(ctx, 'reports.view');
    const def = BuilderDefinitionSchema.parse(definition);
    return this.cached(ctx, `builder:${JSON.stringify(def)}`, filters, async (rc) => {
      const labels = new Labels(rc.tx, rc.filters.locale);
      const result = await new Builder(rc, labels).run(def);
      return this.frame(rc, [result], false);
    });
  }

  private async roleProfile(tx: Tx, roleId: string) {
    const role = await tx.role.findFirst({
      where: { id: roleId },
      include: {
        permissions: {
          where: { permissionKey: { in: ['reports.view', 'goals.view', 'services.view'] } },
        },
      },
    });
    if (!role) throw new AppError(ErrorCode.notFound);
    const scope = (key: string) =>
      (role.permissions.find((p) => p.permissionKey === key)?.scope ?? 'none') as
        'none' | 'own' | 'team' | 'org';
    const profile: HomeProfile | null =
      role.key === ADMIN_ROLE_KEY ? 'admin' : profileOfScope(scope('reports.view'));
    const available: HomeWidget[] = !profile
      ? ['agenda']
      : [
          ...WIDGETS[profile].filter((w) => w !== 'renewals' || scope('services.view') !== 'none'),
          ...(profile !== 'admin' && scope('goals.view') !== 'none' ? (['goals'] as const) : []),
        ];
    return { profile, available };
  }

  /** Sólo se fijan reportes que la persona ve, sin repetir y hasta el máximo. */
  private async checkPinned(tx: Tx, ctx: AccessContext, widgets: LayoutItem[]) {
    const ids = widgets.filter((w) => w.id === 'report').map((w) => w.reportId as string);
    if (ids.length === 0) return;
    if (ids.length > MAX_PINNED_REPORTS || new Set(ids).size !== ids.length) {
      throw invalid('widgets', 'too_many');
    }
    const found = await tx.savedReport.count({
      where: { AND: [{ id: { in: ids } }, visibleReports(ctx)] },
    });
    if (found !== ids.length) throw invalid('widgets', 'not_found');
  }

  /** Descarga de los datos que muestra la pantalla; queda auditada como toda exportación (D14). */
  async export(input: ReportExport): Promise<{ filename: string; body: Buffer; type: string }> {
    const ctx = this.access.current();
    this.access.assert(ctx, 'reports.view');
    const body = await writeSheet(input.format, input.headers, input.rows, input.title);
    await this.tenantDb.run((tx) =>
      this.audit.record(tx, {
        category: 'data_exchange',
        action: 'report.exported',
        entityType: 'report',
        entityId: ctx.memberId,
        context: { title: input.title, format: input.format, rows: input.rows.length },
      }),
    );
    const safe = input.title.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'reporte';
    return {
      filename: `${safe}.${input.format}`,
      body,
      type:
        input.format === 'csv'
          ? 'text/csv; charset=utf-8'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }

  // ── Caché (docs/arquitectura.md §21) ─────────────────────────
  private async cached<T extends Report>(
    ctx: AccessContext,
    name: string,
    filters: ReportFilters,
    compute: (rc: ReportContext) => Promise<T>,
  ): Promise<T> {
    if (filters.from > filters.to) throw invalid('from', 'after_to');
    const days = (Date.parse(filters.to) - Date.parse(filters.from)) / 86_400_000;
    if (days > MAX_PERIOD_DAYS) throw invalid('to', 'too_long');
    const gen = (await this.redis.get(`report-gen:${orgId()}`)) ?? '0';
    // El alcance forma parte de la clave: un cambio de rol no reutiliza cifras de otro alcance.
    const scope = createHash('sha1')
      .update(JSON.stringify([ctx.role?.id, ctx.permissions, ctx.teamIds, ctx.supervisedMemberIds]))
      .digest('hex');
    const hash = createHash('sha1').update(JSON.stringify(filters)).digest('hex');
    const key = `report:${orgId()}:${gen}:${ctx.memberId}:${scope}:${name}:${hash}`;
    const hit = await this.redis.get(key);
    if (hit) return JSON.parse(hit) as T;
    const result = await this.tenantDb.run(
      async (tx) => {
        const { timezone } = await this.preferences.effective(tx, ctx.memberId);
        const rc = await buildContext(
          tx,
          ctx,
          filters,
          {
            access: this.access,
            opportunities: this.opportunities,
            leads: this.leads,
            activities: this.activities,
            parties: this.parties,
            proposals: this.proposals,
          },
          this.clock.now(),
          timezone,
        );
        return compute(rc);
      },
      { timeoutMs: 30_000 },
    );
    await this.redis.set(key, JSON.stringify(result), 'EX', CACHE_SECONDS);
    return result;
  }

  private frame(rc: ReportContext, blocks: ReportBlock[], staleRate: boolean): Report {
    const { current, compare, inProgress } = rc.periods;
    return {
      baseCurrency: rc.rates.baseCurrency,
      period: {
        from: current.from,
        to: current.to,
        compareFrom: compare?.from ?? null,
        compareTo: compare?.to ?? null,
        inProgress,
      },
      scope: scopeLabel(rc.ctx),
      staleRate,
      blocks,
    };
  }

  // ── Secciones de Reportes (docs/ux-ui.md §7.11) ──────────────
  private async build(section: ReportSection, rc: ReportContext): Promise<Report> {
    const opps = new OpportunityMetrics(rc, await loadOpportunities(rc));
    const labels = new Labels(rc.tx, rc.filters.locale);
    const stale = () => opps.live().staleRate;
    switch (section) {
      case 'summary': {
        const proposals = new ProposalMetrics(rc);
        const blocks = [
          block('kpis', {
            metrics: [
              opps.k04(),
              opps.k05(),
              opps.k07(),
              opps.k07b(),
              opps.k08(),
              opps.k09(),
              opps.k10(),
              opps.k11(),
              await opps.k01(),
              await opps.k03(),
            ],
          }),
          block('evolution', { series: [this.evolution(rc, opps)] }),
          block('funnel', { tables: [await this.stagesTable(rc, opps, labels, 'funnel')] }),
          block('proposals', {
            metrics: [
              await proposals.k31(),
              await proposals.k32(),
              await proposals.k33(),
              await proposals.k34(false),
              await proposals.k35(),
            ],
          }),
        ];
        return this.frame(rc, blocks, stale());
      }
      case 'pipeline': {
        const leads = new LeadMetrics(rc, await loadLeads(rc));
        const blocks = [
          block('stages', { tables: [await this.flowTable(rc, opps, labels)] }),
          block('risk', {
            metrics: [await opps.k12(), opps.k13(), opps.k16(), opps.k17(), opps.k18()],
          }),
          block('velocity', { metrics: [opps.k09(), leads.k24(), leads.k23()] }),
          block('leads', {
            metrics: [leads.k19(), leads.k20(), leads.k21(), leads.k22(), leads.k25()],
            tables: [await this.bySource(rc, leads, labels)],
          }),
        ];
        return this.frame(rc, blocks, stale());
      }
      case 'performance':
        return this.frame(
          rc,
          [block('ranking', { tables: [await this.ranking(rc, opps, labels)] })],
          stale(),
        );
      case 'activity': {
        const activities = new ActivityMetrics(rc);
        const blocks = [
          block('kpis', {
            metrics: [
              await activities.k26(),
              await activities.k27(),
              await activities.k29(),
              await activities.k30(),
              opps.k13(),
            ],
          }),
          block('breakdown', { tables: await this.activityTables(rc, activities, labels) }),
        ];
        return this.frame(rc, blocks, stale());
      }
      case 'renewals': {
        if (who(rc).permissions['services.view'].scope === 'none') return this.frame(rc, [], false);
        const renewals = new RenewalMetrics(rc);
        const health = await renewals.k42();
        const blocks = [
          block('kpis', {
            metrics: [
              await renewals.k39(),
              await renewals.k40(),
              await renewals.k41(),
              await renewals.k41b(),
              await renewals.k43(),
            ],
          }),
          block('health', { metrics: [health.metric], tables: [health.table] }),
        ];
        return this.frame(rc, blocks, false);
      }
      case 'losses': {
        const leads = new LeadMetrics(rc, await loadLeads(rc));
        const blocks = [
          block('kpis', { metrics: [opps.k06(), leads.k25()] }),
          block('breakdown', { tables: await this.lossTables(rc, opps, leads, labels) }),
        ];
        return this.frame(rc, blocks, stale());
      }
      case 'times':
        return this.frame(rc, await this.times(rc, opps, labels), stale());
    }
  }

  /**
   * Tiempos de conversión (E12): K09, K23 y K24 desglosados por responsable, equipo, fuente y
   * pipeline (los que admite cada uno), con mediana, promedio y casos, y su evolución mensual; K14
   * por etapa del pipeline elegido.
   */
  private async times(
    rc: ReportContext,
    opps: OpportunityMetrics,
    labels: Labels,
  ): Promise<ReportBlock[]> {
    const builder = new Builder(rc, labels);
    const leads = new LeadMetrics(rc, await loadLeads(rc));
    const kpis = [opps.k09(), leads.k23(), leads.k24()];
    const dims: Record<'K09' | 'K23' | 'K24', ('owner' | 'team' | 'source' | 'pipeline')[]> = {
      K09: ['owner', 'team', 'pipeline'],
      K23: ['owner', 'team', 'source'],
      K24: ['owner', 'team', 'source'],
    };
    const tables: ReportTable[] = [];
    for (const key of ['K09', 'K23', 'K24'] as const) {
      for (const dim of dims[key]) {
        const values = await builder.dimensionValues(dim, {});
        const rows: ReportRow[] = [];
        for (const v of values) {
          const m = await builder.metric(key, v.patch);
          if (!m.sample) continue;
          rows.push({
            ...row(
              v.id,
              v.label,
              { [key]: m.value, [`${key}_avg`]: m.detail.average ?? null, [`${key}_n`]: m.sample },
              m.drill ? { [key]: m.drill } : {},
            ),
            inactive: v.inactive,
          });
        }
        rows.sort((a, b) => (b.cells[`${key}_n`] ?? 0) - (a.cells[`${key}_n`] ?? 0));
        const unit = key === 'K23' ? ('hours' as const) : ('days' as const);
        tables.push({
          id: `${key}:${dim}`,
          columns: [
            { key, unit },
            { key: `${key}_avg`, unit },
            { key: `${key}_n`, unit: 'count' },
          ],
          rows,
        });
      }
    }
    // Evolución mensual de las medianas (un mes sin casos queda vacío).
    const months = monthsOf(rc.periods.current.from, rc.periods.current.to);
    const series: ReportSeries = {
      id: 'times',
      unit: 'days',
      buckets: months,
      series: [],
    };
    for (const key of ['K09', 'K24'] as const) {
      const values: (number | null)[] = [];
      for (const m of months) values.push((await builder.metric(key, {}, m)).value);
      series.series.push({ id: key, label: null, values });
    }
    const hours: ReportSeries = { id: 'times_hours', unit: 'hours', buckets: months, series: [] };
    const k23: (number | null)[] = [];
    for (const m of months) k23.push((await builder.metric('K23', {}, m)).value);
    hours.series.push({ id: 'K23', label: null, values: k23 });
    return [
      block('kpis', { metrics: kpis }),
      block('breakdown', { tables }),
      block('evolution', { series: [series, hours] }),
      block('stages', { tables: [await this.flowTable(rc, opps, labels)] }),
    ];
  }

  /** K04 y K10 (importe) por semana o mes. */
  private evolution(rc: ReportContext, opps: OpportunityMetrics): ReportSeries {
    const parts = buckets(rc.periods.current, rc.weekStart);
    const ranges = parts.map((b) => this.range(rc, b.from, b.to));
    return {
      id: 'evolution',
      unit: 'amount',
      buckets: parts.map(({ from, to }) => ({ from, to })),
      series: [
        { id: 'won', label: null, values: ranges.map((r) => round2(opps.sumOf(opps.won(r)).sum)) },
        {
          id: 'created',
          label: null,
          values: ranges.map((r) =>
            round2(opps.created(r).reduce((a, o) => a + (opps.value(o) ?? 0), 0)),
          ),
        },
      ],
    };
  }

  /** Igual que R-PER: días de la zona de la organización. */
  private range(rc: ReportContext, from: string, to: string): Range {
    const { timezone } = rc.periods;
    return { from, to, start: startOfDay(from, timezone), end: startOfDay(to, timezone, 1) };
  }

  /** K02, K01 y K03 por etapa (embudo y distribución del pipeline). */
  private async stagesTable(
    rc: ReportContext,
    opps: OpportunityMetrics,
    labels: Labels,
    id: string,
  ): Promise<ReportTable> {
    const stock = (await opps.stockAt(rc.periods.stockDay)) as Stock | null;
    await labels.load({});
    const ids = [...(stock?.byStage.keys() ?? [])];
    const pipelines = new Set(ids.map((s) => labels.stage(s)?.pipelineId));
    ids.sort((a, b) => {
      const [pa, sa] = labels.stageOrder(a);
      const [pb, sb] = labels.stageOrder(b);
      return pa - pb || sa - sb;
    });
    return {
      id,
      columns: [
        { key: 'K02', unit: 'count' },
        { key: 'K01', unit: 'amount' },
        { key: 'K03', unit: 'amount' },
      ],
      rows: ids.map((stageId) => {
        const s = stock?.byStage.get(stageId) ?? { count: 0, amount: 0, weighted: 0 };
        const d = drill(rc, '/opportunities', 'open', [eq('stageId', stageId)]);
        return row(
          stageId,
          labels.stageLabel(stageId, pipelines.size > 1),
          {
            K02: s.count,
            K01: round2(s.amount),
            K03: round2(s.weighted),
          },
          rc.periods.stockDay === null ? { K02: d, K01: d, K03: d } : {},
        );
      }),
    };
  }

  /** Vista por etapa de un único pipeline: stock, K15 y K14. */
  private async flowTable(
    rc: ReportContext,
    opps: OpportunityMetrics,
    labels: Labels,
  ): Promise<ReportTable> {
    const pipelineId =
      rc.filters.pipelineId ??
      (
        await rc.tx.pipeline.findFirst({
          where: { archivedAt: null },
          orderBy: [{ isDefault: 'desc' }, { sort: 'asc' }],
          select: { id: true },
        })
      )?.id;
    const columns = [
      { key: 'K02', unit: 'count' as const },
      { key: 'K01', unit: 'amount' as const },
      { key: 'K03', unit: 'amount' as const },
      { key: 'K15', unit: 'rate' as const },
      { key: 'K14', unit: 'seconds' as const },
    ];
    if (!pipelineId) return { id: 'stages', columns, rows: [] };
    const { current } = rc.periods;
    const stages = await rc.tx.pipelineStage.findMany({
      where: { pipelineId },
      orderBy: { sort: 'asc' },
    });
    // Transiciones de las oportunidades del alcance, desde el inicio del período.
    const history = await rc.tx.opportunityStageHistory.findMany({
      where: {
        pipelineId,
        changedAt: { gte: current.start },
        opportunity: {
          AND: [
            rc.where.opportunity,
            ...(rc.filters.ownerId ? [{ ownerId: rc.filters.ownerId }] : []),
            ...(rc.filters.teamId ? [{ teamId: rc.filters.teamId }] : []),
            ...(rc.filters.dealType ? [{ dealType: rc.filters.dealType }] : []),
          ],
        },
      },
      orderBy: [{ changedAt: 'asc' }, { id: 'asc' }],
      select: {
        opportunityId: true,
        fromStageId: true,
        toStageId: true,
        changedAt: true,
        secondsInPreviousStage: true,
      },
    });
    const stock = await opps.stockAt(rc.periods.stockDay);
    await labels.load({});
    return {
      id: 'stages',
      columns,
      rows: stages
        .filter((s) => s.category === 'open' && !s.archivedAt)
        .map((stage) => {
          const flow = stageFlow(stage, stages, history, current.start, current.end);
          const s = stock?.byStage.get(stage.id) ?? { count: 0, amount: 0, weighted: 0 };
          const d = drill(rc, '/opportunities', 'open', [eq('stageId', stage.id)]);
          return row(
            stage.id,
            labels.stageLabel(stage.id, false),
            {
              K02: stock ? s.count : null,
              K01: stock ? round2(s.amount) : null,
              K03: stock ? round2(s.weighted) : null,
              K15: flow.entered > 0 ? flow.advanced / flow.entered : null,
              K14: flow.medianSeconds,
              K14_avg: flow.averageSeconds,
              K15_sample: flow.entered,
              K14_sample: flow.stays,
            },
            rc.periods.stockDay === null ? { K02: d, K01: d } : {},
          );
        }),
    };
  }

  /** Conversión de leads por fuente (K19, K21, K24). */
  private async bySource(
    rc: ReportContext,
    leads: LeadMetrics,
    labels: Labels,
  ): Promise<ReportTable> {
    const { current } = rc.periods;
    const sources = new Set<string | null>(
      [...leads.created(current), ...leads.converted(current)].map((l) => l.sourceId),
    );
    await labels.load({ values: sources });
    const rows = [...sources].map((sourceId) => {
      const scoped = new LeadMetrics(
        { ...rc, filters: { ...rc.filters, sourceId: sourceId ?? undefined } },
        leads.rows.filter((l) => l.sourceId === sourceId),
      );
      const created = scoped.created(current);
      const k21 = scoped.k21();
      const k24 = scoped.k24();
      const filters = sourceId
        ? [eq('sourceId', sourceId)]
        : [{ field: 'sourceId', op: 'empty' as const }];
      return row(
        sourceId ?? 'none',
        labels.value(sourceId),
        {
          K19: created.length,
          K21: k21.value,
          K21_sample: k21.sample,
          K24: k24.value,
        },
        { K19: drill(rc, '/leads', 'all', [...between('createdAt', current), ...filters]) },
      );
    });
    rows.sort((a, b) => (b.cells.K19 ?? 0) - (a.cells.K19 ?? 0));
    return {
      id: 'bySource',
      columns: [
        { key: 'K19', unit: 'count' },
        { key: 'K21', unit: 'rate' },
        { key: 'K24', unit: 'days' },
      ],
      rows,
    };
  }

  /** Rendimiento por vendedor o equipo, con los mismos cálculos de cada indicador. */
  private async ranking(
    rc: ReportContext,
    opps: OpportunityMetrics,
    labels: Labels,
  ): Promise<ReportTable> {
    const { current, compare } = rc.periods;
    const byOwner = rc.filters.groupBy === 'owner';
    const keyOf = (o: OppRow, atClose: boolean) =>
      byOwner
        ? atClose
          ? (o.ownerAtCloseId ?? o.ownerId)
          : o.ownerId
        : atClose
          ? o.teamAtCloseId
          : o.teamId;
    const groups = new Set<string | null>();
    for (const o of opps.won(current)) groups.add(keyOf(o, true));
    for (const o of opps.lost(current)) groups.add(keyOf(o, true));
    for (const o of opps.created(current)) groups.add(keyOf(o, false));
    const activities = await rc.tx.activity.groupBy({
      by: [byOwner ? 'ownerId' : 'teamId'],
      where: new ActivityMetrics(rc).completedWhere(current),
      _count: { _all: true },
    });
    const completed = new Map(
      activities.map((a) => [(byOwner ? a.ownerId : a.teamId) ?? null, a._count._all] as const),
    );
    for (const k of completed.keys()) groups.add(k);
    await labels.load(byOwner ? { members: groups } : { teams: groups });
    const rows: ReportRow[] = [];
    for (const g of groups) {
      if (byOwner && g === null) continue;
      const filters = {
        ...rc.filters,
        ...(byOwner ? { ownerId: g as string } : { teamId: g ?? undefined }),
      };
      if (!byOwner && g === null) delete filters.teamId;
      const m = new OpportunityMetrics({ ...rc, filters }, opps.rows);
      const k04 = m.k04();
      const k07 = m.k07();
      const k08 = m.k08();
      const k09 = m.k09();
      const name = byOwner ? labels.member(g) : labels.team(g);
      const wonDrill = drill(
        { ...rc, filters },
        '/opportunities',
        'won',
        between('closedAt', current),
      );
      rows.push({
        id: g ?? 'none',
        label: name?.name ?? null,
        inactive: name ? !name.active : false,
        cells: {
          K10: m.created(current).length,
          K05: m.won(current).length,
          K04: k04.value,
          ...(compare ? { K04_previous: k04.previous ?? null } : {}),
          K07: k07.value,
          K07_sample: k07.sample,
          K08: k08.value,
          K09: k09.value,
          K26: completed.get(g) ?? 0,
        },
        drill: {
          K10: drill({ ...rc, filters }, '/opportunities', 'all', between('createdAt', current)),
          K05: wonDrill,
          K04: wonDrill,
          K26: drill(
            { ...rc, filters },
            '/activities',
            'completed',
            between('completedAt', current),
          ),
        },
      });
    }
    rows.sort((a, b) => (b.cells.K04 ?? 0) - (a.cells.K04 ?? 0));
    return {
      id: 'ranking',
      columns: [
        { key: 'K10', unit: 'count' },
        { key: 'K05', unit: 'count' },
        { key: 'K04', unit: 'amount' },
        ...(compare ? [{ key: 'K04_previous', unit: 'amount' as const }] : []),
        { key: 'K07', unit: 'rate' },
        { key: 'K08', unit: 'amount' },
        { key: 'K09', unit: 'days' },
        { key: 'K26', unit: 'count' },
      ],
      rows,
    };
  }

  /** K26 por tipo, responsable y resultado; K27 por responsable. */
  private async activityTables(
    rc: ReportContext,
    activities: ActivityMetrics,
    labels: Labels,
  ): Promise<ReportTable[]> {
    const { current } = rc.periods;
    const where = activities.completedWhere(current);
    const [byType, byOwner, overdue, byOutcome] = await Promise.all([
      rc.tx.activity.groupBy({ by: ['type'], where, _count: { _all: true } }),
      rc.tx.activity.groupBy({ by: ['ownerId'], where, _count: { _all: true } }),
      rc.tx.activity.groupBy({
        by: ['ownerId'],
        where: activities.overdueWhere(),
        _count: { _all: true },
      }),
      rc.tx.activity.groupBy({ by: ['outcomeId'], where, _count: { _all: true } }),
    ]);
    const owners = new Set([...byOwner.map((r) => r.ownerId), ...overdue.map((r) => r.ownerId)]);
    await labels.load({ members: owners, values: byOutcome.map((r) => r.outcomeId) });
    const completedDrill = (extra: ReturnType<typeof eq>[]) =>
      drill(rc, '/activities', 'completed', [...between('completedAt', current), ...extra]);
    return [
      {
        id: 'byType',
        columns: [{ key: 'K26', unit: 'count' }],
        rows: byType.map((r) =>
          row(r.type, null, { K26: r._count._all }, { K26: completedDrill([eq('type', r.type)]) }),
        ),
      },
      {
        id: 'byOwner',
        columns: [
          { key: 'K26', unit: 'count' },
          { key: 'K27', unit: 'count' },
        ],
        rows: [...owners]
          .map((ownerId) => {
            const name = labels.member(ownerId);
            return {
              ...row(
                ownerId,
                name?.name ?? null,
                {
                  K26: byOwner.find((r) => r.ownerId === ownerId)?._count._all ?? 0,
                  K27: overdue.find((r) => r.ownerId === ownerId)?._count._all ?? 0,
                },
                {
                  K26: completedDrill([eq('ownerId', ownerId)]),
                  K27: drill(rc, '/activities', 'overdue', [eq('ownerId', ownerId)]),
                },
              ),
              inactive: name ? !name.active : false,
            };
          })
          .sort((a, b) => (b.cells.K26 ?? 0) - (a.cells.K26 ?? 0)),
      },
      {
        id: 'byOutcome',
        columns: [{ key: 'K26', unit: 'count' }],
        rows: byOutcome
          .map((r) =>
            row(
              r.outcomeId ?? 'none',
              labels.value(r.outcomeId),
              { K26: r._count._all },
              {
                K26: completedDrill(r.outcomeId ? [eq('outcomeId', r.outcomeId)] : []),
              },
            ),
          )
          .sort((a, b) => (b.cells.K26 ?? 0) - (a.cells.K26 ?? 0)),
      },
    ];
  }

  /** K06b por motivo, etapa de pérdida y responsable al cierre; K25b por motivo. */
  private async lossTables(
    rc: ReportContext,
    opps: OpportunityMetrics,
    leads: LeadMetrics,
    labels: Labels,
  ): Promise<ReportTable[]> {
    const { current } = rc.periods;
    const lost = opps.lost(current);
    // Etapa en la que se perdió: la de origen del último paso a la etapa perdida.
    const history = lost.length
      ? await rc.tx.opportunityStageHistory.findMany({
          where: { opportunityId: { in: lost.map((o) => o.id) }, toStage: { category: 'lost' } },
          orderBy: { changedAt: 'desc' },
          select: { opportunityId: true, fromStageId: true },
        })
      : [];
    const lostAt = new Map<string, string | null>();
    for (const h of history)
      if (!lostAt.has(h.opportunityId)) lostAt.set(h.opportunityId, h.fromStageId);
    const disqualified = leads.disqualified(current);
    await labels.load({
      values: [
        ...lost.map((o) => o.lostReasonId),
        ...disqualified.map((l) => l.disqualifyReasonId),
      ],
      members: lost.map((o) => o.ownerAtCloseId ?? o.ownerId),
    });
    const group = <K extends string | null>(rows: OppRow[], keyOf: (o: OppRow) => K) => {
      const out = new Map<K, OppRow[]>();
      for (const o of rows) out.set(keyOf(o), [...(out.get(keyOf(o)) ?? []), o]);
      return out;
    };
    const lostDrill = (extra: ReturnType<typeof eq>[]) =>
      drill(rc, '/opportunities', 'lost', [...between('closedAt', current), ...extra]);
    const lostRows = (
      map: Map<string | null, OppRow[]>,
      label: (k: string | null) => string | null,
      drillOf: (k: string | null) => ReturnType<typeof eq>[] | null,
    ) =>
      [...map.entries()]
        .map(([k, rows]) => {
          const d = drillOf(k);
          return row(
            k ?? 'none',
            label(k),
            { count: rows.length, amount: round2(opps.sumOf(rows).sum) },
            d ? { count: lostDrill(d) } : {},
          );
        })
        .sort((a, b) => (b.cells.count ?? 0) - (a.cells.count ?? 0));
    const columns = [
      { key: 'count', unit: 'count' as const },
      { key: 'amount', unit: 'amount' as const },
    ];
    const reasons = new Map<string | null, number>();
    for (const l of disqualified)
      reasons.set(l.disqualifyReasonId, (reasons.get(l.disqualifyReasonId) ?? 0) + 1);
    return [
      {
        id: 'lostByReason',
        columns,
        rows: lostRows(
          group(lost, (o) => o.lostReasonId),
          labels.value,
          (k) => (k ? [eq('lostReasonId', k)] : []),
        ),
      },
      {
        id: 'lostByStage',
        columns,
        rows: lostRows(
          group(lost, (o) => lostAt.get(o.id) ?? null),
          (k) => (k ? labels.stageLabel(k, !rc.filters.pipelineId) : null),
          () => null,
        ),
      },
      {
        id: 'lostByOwner',
        columns,
        rows: lostRows(
          group(lost, (o) => o.ownerAtCloseId ?? o.ownerId),
          (k) => labels.member(k)?.name ?? null,
          () => null,
        ),
      },
      {
        id: 'disqualifiedByReason',
        columns: [{ key: 'count', unit: 'count' }],
        rows: [...reasons.entries()]
          .map(([k, count]) =>
            row(
              k ?? 'none',
              labels.value(k),
              { count },
              {
                count: drill(rc, '/leads', 'disqualified', [
                  ...between('disqualifiedAt', current),
                  ...(k ? [eq('disqualifyReasonId', k)] : []),
                ]),
              },
            ),
          )
          .sort((a, b) => (b.cells.count ?? 0) - (a.cells.count ?? 0)),
      },
    ];
  }

  // ── Inicio por rol (docs/ux-ui.md §8, indicadores.md §4) ─────
  private profileOf(ctx: AccessContext): HomeProfile | null {
    if (ctx.role?.key === ADMIN_ROLE_KEY) return 'admin';
    return profileOfScope(ctx.permissions['reports.view'].scope);
  }

  /** Widgets del perfil; objetivos con `goals.view` y renovaciones con `services.view` (E9, E12). */
  private available(ctx: AccessContext, profile: HomeProfile | null): HomeWidget[] {
    if (!profile) return ['agenda'];
    return [
      ...WIDGETS[profile].filter(
        (w) => w !== 'renewals' || ctx.permissions['services.view'].scope !== 'none',
      ),
      ...(profile !== 'admin' && this.access.has(ctx, 'goals.view') ? (['goals'] as const) : []),
    ];
  }

  /**
   * Disposición: la propia; si no hay, la del rol (E12); si no, la del perfil. Los reportes fijados
   * que la persona ya no ve se omiten; los widgets nuevos van al final, visibles.
   */
  private async layoutOf(tx: Tx, ctx: AccessContext, available: HomeWidget[]) {
    const own = await tx.dashboardLayout.findFirst({ where: { memberId: ctx.memberId } });
    const role =
      own || !ctx.role
        ? null
        : await tx.dashboardLayout.findFirst({ where: { roleId: ctx.role.id } });
    const saved = own ?? role;
    const source: Home['layoutSource'] = own ? 'member' : role ? 'role' : 'profile';
    const parsed = HomeLayoutSchema.shape.widgets.safeParse(saved?.widgets ?? []);
    const raw = (parsed.success ? parsed.data : []) as LayoutItem[];
    const reportIds = raw.filter((w) => w.id === 'report').map((w) => w.reportId as string);
    const reports = reportIds.length
      ? await tx.savedReport.findMany({
          where: { AND: [{ id: { in: reportIds } }, visibleReports(ctx)] },
          select: { id: true, name: true, definition: true },
        })
      : [];
    const byId = new Map(reports.map((r) => [r.id, r]));
    const chosen: Home['layout'] = [];
    for (const w of raw) {
      if (w.id === 'report') {
        const r = byId.get(w.reportId as string);
        const def = r ? BuilderDefinitionSchema.safeParse(r.definition) : null;
        if (r && def?.success) chosen.push({ ...w, name: r.name, chart: def.data.chart });
      } else if (available.includes(w.id) && !chosen.some((c) => c.id === w.id)) {
        chosen.push(w);
      }
    }
    const layout: Home['layout'] = [
      ...chosen,
      ...available
        .filter((id) => !chosen.some((w) => w.id === id))
        .map((id) => ({ id, hidden: false })),
    ];
    return { layout, source, definitions: new Map(reports.map((r) => [r.id, r.definition])) };
  }

  private async buildHome(rc: ReportContext): Promise<Home> {
    const ctx = who(rc);
    const profile = this.profileOf(ctx);
    const activities = new ActivityMetrics(rc);
    const k28 = await activities.k28();
    if (!profile) {
      // Sin reportes: sólo la agenda propia.
      const base = this.frame(rc, [], false);
      const { layout, source } = await this.layoutOf(rc.tx, ctx, ['agenda']);
      return {
        ...base,
        profile: 'seller',
        layout: layout.filter((w) => w.id === 'agenda'),
        layoutSource: source,
        line: { today: k28.value ?? 0, overdue: 0, stalled: 0, stalledAmount: 0 },
      };
    }
    const { layout, source, definitions } = await this.layoutOf(
      rc.tx,
      ctx,
      this.available(ctx, profile),
    );
    const visible = new Set(layout.filter((w) => !w.hidden).map((w) => w.id));
    const opps = new OpportunityMetrics(rc, await loadOpportunities(rc));
    const labels = new Labels(rc.tx, rc.filters.locale);
    const blocks: ReportBlock[] = [];
    const k27 = await activities.k27();
    const k12 = await opps.k12();

    if (visible.has('kpis')) {
      const metrics =
        profile === 'admin'
          ? [await new AdminMetrics(rc).k44(), await new AdminMetrics(rc).k45()]
          : profile === 'management'
            ? [
                opps.k04(),
                await opps.k01(),
                await opps.k03(),
                opps.k09(),
                new LeadMetrics(rc, await loadLeads(rc)).k21(),
              ]
            : [await opps.k01(), opps.k04(), opps.k07(), await activities.k26()];
      blocks.push(block('kpis', { metrics }));
    }
    if (visible.has('health')) {
      const h = await new AdminMetrics(rc).health();
      blocks.push(
        block('health', {
          metrics: Object.entries(h).map(([key, value]) =>
            metric(key, 'count', key === 'recentImports' ? 'neutral' : 'down', {
              value,
              notes: ['live'],
            }),
          ),
        }),
      );
    }
    if (visible.has('evolution'))
      blocks.push(
        block('evolution', { series: [await this.homeEvolution(rc, opps, profile, labels)] }),
      );
    if (visible.has('distribution'))
      blocks.push(
        block('distribution', {
          tables: [await this.stagesTable(rc, opps, labels, 'distribution')],
        }),
      );
    if (visible.has('overdue')) {
      const tables: ReportTable[] = [];
      if (profile === 'supervisor' || profile === 'management') {
        const by = profile === 'supervisor' ? 'ownerId' : 'teamId';
        const rows = await rc.tx.activity.groupBy({
          by: [by],
          where: activities.overdueWhere(),
          _count: { _all: true },
        });
        const ids = rows.map((r) => (r as Record<string, unknown>)[by] as string | null);
        await labels.load(by === 'ownerId' ? { members: ids } : { teams: ids });
        tables.push({
          id: 'overdueBy',
          columns: [{ key: 'K27', unit: 'count' }],
          rows: rows
            .map((r) => {
              const id = (r as Record<string, unknown>)[by] as string | null;
              const name = by === 'ownerId' ? labels.member(id) : labels.team(id);
              return {
                ...row(
                  id ?? 'none',
                  name?.name ?? null,
                  { K27: r._count._all },
                  {
                    K27: drill(rc, '/activities', 'overdue', id ? [eq(by, id)] : []),
                  },
                ),
                inactive: name ? !name.active : false,
              };
            })
            .sort((a, b) => (b.cells.K27 ?? 0) - (a.cells.K27 ?? 0)),
        });
      }
      blocks.push(block('overdue', { metrics: [k27], tables }));
    }
    if (visible.has('stalled')) {
      const stalled = opps.open().filter((o) => o.isStalled);
      const top = stalled
        .map((o) => ({ o, value: opps.value(o) }))
        .sort((a, b) => (b.value ?? -1) - (a.value ?? -1))
        .slice(0, TOP);
      const now = rc.periods.now.getTime();
      blocks.push(
        block('stalled', {
          metrics: [k12, opps.k13()],
          tables: [
            {
              id: 'stalledTop',
              columns: [
                { key: 'amount', unit: 'amount' },
                { key: 'days', unit: 'days' },
              ],
              rows: top.map(({ o, value }) => ({
                ...row(
                  o.id,
                  o.name,
                  {
                    amount: value === null ? null : round2(value),
                    days: Math.floor((now - o.stageEnteredAt.getTime()) / 86_400_000),
                  },
                  {},
                ),
                href: `/opportunities?open=${o.id}`,
              })),
            },
          ],
        }),
      );
    }
    if (visible.has('proposals')) {
      const p = new ProposalMetrics(rc);
      blocks.push(
        block('proposals', {
          metrics: [profile === 'supervisor' ? await p.k34(true) : await p.k32()],
        }),
      );
    }
    if (visible.has('leads')) {
      const leads = new LeadMetrics(rc, await loadLeads(rc));
      blocks.push(
        profile === 'management'
          ? block('leads', {
              metrics: [leads.k21()],
              tables: [await this.bySource(rc, leads, labels)],
            })
          : block('leads', { metrics: [leads.k20()] }),
      );
    }
    if (visible.has('renewals')) {
      const renewals = new RenewalMetrics(rc);
      blocks.push(
        profile === 'management'
          ? block('renewals', {
              metrics: [await renewals.k39(await this.quarter(rc)), await renewals.k41()],
            })
          : block('renewals', {
              metrics: [await renewals.k40()],
              tables: [await renewals.upcoming(30, TOP)],
            }),
      );
    }
    // E12: reportes guardados fijados, con el período y la comparación de Inicio.
    for (const w of layout) {
      if (w.id !== 'report' || w.hidden || !w.reportId) continue;
      const def = BuilderDefinitionSchema.parse(definitions.get(w.reportId));
      const result = await new Builder(rc, labels).run(def);
      blocks.push({ ...result, id: `report:${w.reportId}` });
    }
    return {
      ...this.frame(rc, blocks, opps.live().staleRate),
      profile,
      layout,
      layoutSource: source,
      line: {
        today: k28.value ?? 0,
        overdue: k27.value ?? 0,
        stalled: k12.value ?? 0,
        stalledAmount: (k12.detail.amount as number | null) ?? 0,
      },
    };
  }

  /** Trimestre en curso, alineado con el inicio del año fiscal (K39 de gerencia). */
  private async quarter(rc: ReportContext): Promise<Range> {
    const { fiscalYearStartMonth } = await rc.tx.orgSettings.findFirstOrThrow({
      select: { fiscalYearStartMonth: true },
    });
    const [y, m] = rc.periods.today.split('-').map(Number) as [number, number];
    const offset = (m - fiscalYearStartMonth + 12) % 12;
    const first = new Date(Date.UTC(y, m - 1 - (offset % 3), 1));
    const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 3, 0));
    const from = first.toISOString().slice(0, 10);
    const to = last.toISOString().slice(0, 10);
    return this.range(rc, from, to);
  }

  /** Vendedor: propio; supervisor: apilado por vendedor; gerencia: contra el año anterior. */
  private async homeEvolution(
    rc: ReportContext,
    opps: OpportunityMetrics,
    profile: HomeProfile,
    labels: Labels,
  ): Promise<ReportSeries> {
    const parts = buckets(rc.periods.current, rc.weekStart);
    const ranges = parts.map((b) => this.range(rc, b.from, b.to));
    const won = (m: OpportunityMetrics, r: Range) => round2(m.sumOf(m.won(r)).sum);
    const base = {
      id: 'evolution',
      unit: 'amount' as const,
      buckets: parts.map(({ from, to }) => ({ from, to })),
    };
    if (profile === 'supervisor') {
      const owners = new Set(
        opps.won(rc.periods.current).map((o) => o.ownerAtCloseId ?? o.ownerId),
      );
      await labels.load({ members: owners });
      return {
        ...base,
        series: [...owners].map((ownerId) => {
          const m = new OpportunityMetrics(
            { ...rc, filters: { ...rc.filters, ownerId } },
            opps.rows,
          );
          return {
            id: ownerId,
            label: labels.member(ownerId)?.name ?? null,
            values: ranges.map((r) => won(m, r)),
          };
        }),
      };
    }
    if (profile === 'management') {
      const lastYear = ranges.map((r) => this.range(rc, shiftYear(r.from), shiftYear(r.to)));
      // Lo del año anterior puede no estar cargado: se lee aparte con el mismo cálculo.
      const older = new OpportunityMetrics(
        rc,
        (await rc.tx.opportunity.findMany({
          where: {
            AND: [
              rc.where.opportunity,
              {
                status: 'won',
                closedAt: { gte: lastYear[0]?.start, lt: lastYear[lastYear.length - 1]?.end },
              },
              ...(rc.filters.pipelineId ? [{ pipelineId: rc.filters.pipelineId }] : []),
              ...(rc.filters.dealType ? [{ dealType: rc.filters.dealType }] : []),
            ],
          },
          select: OPP_SELECT_FOR_WON,
        })) as unknown as OppRow[],
      );
      return {
        ...base,
        series: [
          { id: 'current', label: null, values: ranges.map((r) => won(opps, r)) },
          { id: 'previousYear', label: null, values: lastYear.map((r) => won(older, r)) },
        ],
      };
    }
    return {
      ...base,
      series: [{ id: 'won', label: null, values: ranges.map((r) => won(opps, r)) }],
    };
  }
}

const OPP_SELECT_FOR_WON = {
  id: true,
  status: true,
  amount: true,
  amountBase: true,
  closedAt: true,
  ownerId: true,
  teamId: true,
  ownerAtCloseId: true,
  teamAtCloseId: true,
} as const;

function shiftYear(day: string): string {
  const [y, m, d] = day.split('-') as [string, string, string];
  return m === '02' && d === '29' ? `${Number(y) - 1}-02-28` : `${Number(y) - 1}-${m}-${d}`;
}

function row(
  id: string,
  label: string | null,
  cells: Record<string, number | null>,
  drills: ReportRow['drill'],
): ReportRow {
  return { id, label, inactive: false, cells, drill: drills };
}

/** Meses calendario cortados al período. */
function monthsOf(from: string, to: string): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  let cur = from;
  while (cur <= to) {
    const [y, m] = cur.split('-').map(Number) as [number, number];
    const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
    const end = addDays(next, -1);
    out.push({ from: cur, to: end > to ? to : end });
    cur = next;
  }
  return out;
}

function profileOfScope(scope: 'none' | 'own' | 'team' | 'org'): HomeProfile | null {
  if (scope === 'none') return null;
  return scope === 'org' ? 'management' : scope === 'team' ? 'supervisor' : 'seller';
}
