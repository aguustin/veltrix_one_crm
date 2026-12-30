import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import {
  DISMISS_DAYS,
  DomainEventType,
  ErrorCode,
  MIN_SAMPLE,
  type DismissSuggestion,
  type IntelligenceSettings,
  type NextActionDto,
  type SuggestionEntity,
} from '@crm/contracts';
import { newId, type Clock } from '@crm/shared';
import type { Job } from 'bullmq';
import { CLOCK } from '../../core/clock/clock';
import { requestContext } from '../../core/context/request-context';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { SystemDb } from '../../core/db/system-db';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { ConsumerRegistry } from '../../core/outbox/consumer-registry';
import { Outbox } from '../../core/outbox/outbox';
import { JobRegistry } from '../../core/queue/job-registry';
import { QueueService } from '../../core/queue/queue.service';
import { QueueName } from '../../core/queue/queues';
import { Scheduler } from '../../core/queue/scheduler';
import { AccessService } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { LeadAccess } from '../leads/lead-access';
import { OpportunityAccess } from '../sales/opportunity-access';
import { assessRisk, scoreLead, settingsOf, toSourceRates, type SourceRates } from './scoring';

const DAY_MS = 86_400_000;
const BATCH = 500;
const DAILY_JOB = 'intelligence.daily';
const ORG_JOB = 'intelligence.org';
/** Propuesta enviada sin respuesta: se sugiere hacer seguimiento a partir de estos días. */
const PROPOSAL_FOLLOW_UP_DAYS = 7;
/** Una prioridad inicial avisa (evento) sólo si el lead es nuevo: no al calcular por primera vez. */
const NEW_LEAD_MS = DAY_MS;

type ActivityType = NextActionDto['activityType'];

const LEAD_EVENTS: readonly DomainEventType[] = [
  DomainEventType.leadCreated,
  DomainEventType.leadUpdated,
  DomainEventType.leadStatusChanged,
  DomainEventType.leadReopened,
  DomainEventType.leadConverted,
  DomainEventType.leadDisqualified,
  DomainEventType.leadRestored,
];
const OPPORTUNITY_EVENTS: readonly DomainEventType[] = [
  DomainEventType.opportunityCreated,
  DomainEventType.opportunityUpdated,
  DomainEventType.opportunityStageChanged,
  DomainEventType.opportunityWon,
  DomainEventType.opportunityLost,
  DomainEventType.opportunityReopened,
  DomainEventType.opportunityRestored,
];
const ACTIVITY_EVENTS = [
  DomainEventType.activityCreated,
  DomainEventType.activityUpdated,
  DomainEventType.activityCompleted,
];

/**
 * E18 (D36): prioridad de leads, riesgo de oportunidades y próxima acción sugerida. Reglas y
 * estadísticas de la propia organización; nada sale del CRM. Se recalcula al cambiar el registro
 * (consumidor de eventos) y una vez por día (el paso del tiempo). Los cambios de puntuación y de
 * riesgo no emiten `*.updated`: sólo `lead.priority_changed` y `opportunity.risk_flagged`, que
 * pueden disparar reglas de E11.
 */
@Injectable()
export class IntelligenceService implements OnModuleInit {
  private readonly logger = new Logger(IntelligenceService.name);

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly systemDb: SystemDb,
    private readonly access: AccessService,
    private readonly leads: LeadAccess,
    private readonly opportunities: OpportunityAccess,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    private readonly consumers: ConsumerRegistry,
    private readonly jobs: JobRegistry,
    private readonly queues: QueueService,
    private readonly scheduler: Scheduler,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    this.consumers.register({
      name: 'intelligence.refresh',
      eventTypes: [...LEAD_EVENTS, ...OPPORTUNITY_EVENTS, ...ACTIVITY_EVENTS],
      handle: async (event, tx) => {
        const type = event.eventType as DomainEventType;
        if (LEAD_EVENTS.includes(type)) return void (await this.refreshLeads(tx, [event.entityId]));
        if (OPPORTUNITY_EVENTS.includes(type))
          return void (await this.refreshOpportunities(tx, [event.entityId]));
        const links = await tx.activityLink.findMany({
          where: { activityId: event.entityId },
          select: { leadId: true, opportunityId: true },
        });
        const leadIds = links.flatMap((l) => (l.leadId ? [l.leadId] : []));
        const oppIds = links.flatMap((l) => (l.opportunityId ? [l.opportunityId] : []));
        if (leadIds.length) await this.refreshLeads(tx, leadIds);
        if (oppIds.length) await this.refreshOpportunities(tx, oppIds);
      },
    });

    this.scheduler.register({
      id: 'intelligence-daily',
      queue: QueueName.maintenance,
      jobName: DAILY_JOB,
      everyMs: DAY_MS,
    });
    this.jobs.register(QueueName.maintenance, DAILY_JOB, async () => {
      const orgs = (await this.systemDb.listOrganizations()).filter((o) => o.status === 'active');
      await this.queues
        .get(QueueName.maintenance)
        .addBulk(orgs.map((o) => ({ name: ORG_JOB, data: { organizationId: o.id } })));
      return { organizations: orgs.length };
    });
    this.jobs.register(QueueName.maintenance, ORG_JOB, (job: Job) => {
      const { organizationId } = job.data as { organizationId: string };
      return requestContext.run(
        { requestId: `job:${job.id}`, actorType: 'system', organizationId },
        () => this.refreshAll(organizationId),
      );
    });
  }

  /** Recalcula todos los leads y oportunidades abiertos de la organización, por tandas. */
  async refreshAll(organizationId: string): Promise<{ leads: number; opportunities: number }> {
    const count = { leads: 0, opportunities: 0 };
    for (const kind of ['leads', 'opportunities'] as const) {
      let after: string | undefined;
      for (;;) {
        const ids = await this.tenantDb.run(
          async (tx) => {
            const where = { deletedAt: null, ...(after ? { id: { gt: after } } : {}) };
            const rows =
              kind === 'leads'
                ? await tx.lead.findMany({
                    where: {
                      ...where,
                      OR: [
                        { status: { category: { in: ['open', 'qualified'] } } },
                        { score: { not: null } },
                      ],
                    },
                    orderBy: { id: 'asc' },
                    select: { id: true },
                    take: BATCH,
                  })
                : await tx.opportunity.findMany({
                    where: { ...where, OR: [{ status: 'open' }, { atRisk: true }] },
                    orderBy: { id: 'asc' },
                    select: { id: true },
                    take: BATCH,
                  });
            const list = rows.map((r) => r.id);
            if (kind === 'leads') await this.refreshLeads(tx, list);
            else await this.refreshOpportunities(tx, list);
            return list;
          },
          { organizationId, timeoutMs: 120_000 },
        );
        count[kind] += ids.length;
        if (ids.length < BATCH) break;
        after = ids[ids.length - 1];
      }
    }
    return count;
  }

  // ── Prioridad de leads ───────────────────────────────────────
  async refreshLeads(tx: Tx, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const now = this.clock.now();
    const settings = await this.settingsIn(tx);
    const rates = await this.sourceRates(tx, now);
    const leads = await tx.lead.findMany({
      where: { id: { in: ids } },
      include: {
        status: { select: { category: true } },
        contactPoints: { select: { type: true } },
      },
    });
    for (const l of leads) {
      const open =
        !l.deletedAt && (l.status.category === 'open' || l.status.category === 'qualified');
      if (!open) {
        if (l.score !== null)
          await tx.$executeRaw`
            UPDATE lead SET score = NULL, priority = NULL, score_reasons = NULL, scored_at = ${now}
             WHERE id = ${l.id}::uuid`;
        continue;
      }
      const result = scoreLead(
        {
          sourceId: l.sourceId,
          hasEmail: l.contactPoints.some((c) => c.type === 'email'),
          hasPhone: l.contactPoints.some((c) => ['phone', 'mobile', 'whatsapp'].includes(c.type)),
          companyName: l.companyName,
          createdAt: l.createdAt,
          firstContactedAt: l.firstContactedAt,
          lastInteractionAt: l.lastInteractionAt,
          nextActivityAt: l.nextActivityAt,
        },
        rates,
        settings,
        now,
      );
      if (
        l.score === result.score &&
        l.priority === result.priority &&
        JSON.stringify(l.scoreReasons) === JSON.stringify(result.reasons)
      )
        continue;
      // Sin `updatedAt` ni `version`: la puntuación no es una edición del lead.
      await tx.$executeRaw`
        UPDATE lead SET score = ${result.score}, priority = ${result.priority},
               score_reasons = ${JSON.stringify(result.reasons)}::jsonb, scored_at = ${now}
         WHERE id = ${l.id}::uuid`;
      const first = l.priority === null;
      if (
        l.priority !== result.priority &&
        (!first || now.getTime() - l.createdAt.getTime() < NEW_LEAD_MS)
      ) {
        await this.outbox.record(tx, {
          eventType: DomainEventType.leadPriorityChanged,
          entityType: 'lead',
          entityId: l.id,
          payload: { from: l.priority, to: result.priority, score: result.score },
        });
      }
    }
  }

  /** Tasa de conversión de los leads cerrados del último año, por fuente. */
  private async sourceRates(tx: Tx, now: Date): Promise<SourceRates> {
    const since = new Date(now.getTime() - 365 * DAY_MS);
    const rows = await tx.$queryRaw<
      { sourceId: string | null; converted: number; closed: number }[]
    >`
      SELECT l.source_id AS "sourceId",
             (count(*) FILTER (WHERE s.category = 'converted'))::int AS converted,
             count(*)::int AS closed
        FROM lead l JOIN lead_status s ON s.id = l.status_id
       WHERE l.deleted_at IS NULL AND s.category IN ('converted', 'disqualified')
         AND l.status_changed_at > ${since}
       GROUP BY l.source_id`;
    return toSourceRates(rows);
  }

  // ── Riesgo de oportunidades ──────────────────────────────────
  async refreshOpportunities(tx: Tx, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const now = this.clock.now();
    const settings = await this.settingsIn(tx);
    const opps = await tx.opportunity.findMany({ where: { id: { in: ids } } });
    const open = opps.filter((o) => !o.deletedAt && o.status === 'open');
    const medians = await this.stageMedians(tx, now);
    const changes = await this.recentChanges(
      tx,
      open.map((o) => o.id),
      now,
    );
    for (const o of opps) {
      const reasons = open.includes(o)
        ? assessRisk(
            {
              createdAt: o.createdAt,
              lastInteractionAt: o.lastInteractionAt,
              expectedCloseDate: o.expectedCloseDate,
              stageEnteredAt: o.stageEnteredAt,
              stageMedianSeconds: medians.get(o.stageId) ?? null,
              closeDatePushes: changes.get(o.id)?.pushes ?? 0,
              amountBefore: changes.get(o.id)?.amountBefore ?? null,
              amount: o.amount === null ? null : Number(o.amount),
            },
            settings,
            now,
          )
        : [];
      const atRisk = reasons.length > 0;
      if (o.atRisk === atRisk && JSON.stringify(o.riskReasons) === JSON.stringify(reasons))
        continue;
      const since = atRisk ? (o.atRisk ? o.riskSince : now) : null;
      await tx.$executeRaw`
        UPDATE opportunity SET at_risk = ${atRisk}, risk_reasons = ${JSON.stringify(reasons)}::jsonb,
               risk_since = ${since}
         WHERE id = ${o.id}::uuid`;
      if (atRisk && !o.atRisk) {
        await this.outbox.record(tx, {
          eventType: DomainEventType.opportunityRiskFlagged,
          entityType: 'opportunity',
          entityId: o.id,
          payload: { reasons: reasons.map((r) => r.key), ownerId: o.ownerId },
        });
      }
    }
  }

  /** Mediana de permanencia por etapa en el último año, con muestra suficiente. */
  private async stageMedians(tx: Tx, now: Date): Promise<Map<string, number>> {
    const since = new Date(now.getTime() - 365 * DAY_MS);
    const rows = await tx.$queryRaw<{ stageId: string; median: number; n: number }[]>`
      SELECT from_stage_id AS "stageId",
             percentile_cont(0.5) WITHIN GROUP (ORDER BY seconds_in_previous_stage)::float8 AS median,
             count(*)::int AS n
        FROM opportunity_stage_history
       WHERE from_stage_id IS NOT NULL AND seconds_in_previous_stage IS NOT NULL
         AND changed_at > ${since}
       GROUP BY from_stage_id`;
    return new Map(
      rows.filter((r) => r.n >= MIN_SAMPLE.stageMedian).map((r) => [r.stageId, r.median]),
    );
  }

  /** Cambios de fecha de cierre e importe de los últimos 30 días, según la auditoría. */
  private async recentChanges(
    tx: Tx,
    ids: string[],
    now: Date,
  ): Promise<Map<string, { pushes: number; amountBefore: number | null }>> {
    const out = new Map<string, { pushes: number; amountBefore: number | null }>();
    if (ids.length === 0) return out;
    const since = new Date(now.getTime() - 30 * DAY_MS);
    const rows = await tx.$queryRaw<
      { id: string; changes: Record<string, { from?: unknown; to?: unknown }> }[]
    >`
      SELECT entity_id AS id, changes FROM audit_log
       WHERE entity_type = 'opportunity' AND action = 'opportunity.updated'
         AND occurred_at > ${since} AND entity_id = ANY(${ids}::text[])
         AND (changes ? 'expectedCloseDate' OR changes ? 'amount')
       ORDER BY occurred_at ASC`;
    for (const r of rows) {
      const entry = out.get(r.id) ?? { pushes: 0, amountBefore: null };
      const date = r.changes.expectedCloseDate;
      if (
        date &&
        typeof date.from === 'string' &&
        typeof date.to === 'string' &&
        date.to > date.from
      )
        entry.pushes += 1;
      const amount = r.changes.amount;
      if (
        amount &&
        entry.amountBefore === null &&
        amount.from !== null &&
        amount.from !== undefined
      ) {
        const n = Number(amount.from);
        if (Number.isFinite(n)) entry.amountBefore = n;
      }
      out.set(r.id, entry);
    }
    return out;
  }

  // ── Próxima acción ───────────────────────────────────────────
  async nextActions(entity: SuggestionEntity, id: string): Promise<{ items: NextActionDto[] }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const now = this.clock.now();
      const settings = await this.settingsIn(tx);
      const items: NextActionDto[] = [];
      const idleSince = (last: Date | null, created: Date) => {
        const d = Math.floor((now.getTime() - (last ?? created).getTime()) / DAY_MS);
        return d >= settings.inactivityDays ? d : null;
      };

      if (entity === 'lead') {
        const l = await this.leads.load(tx, ctx, id);
        const status = await tx.leadStatus.findFirst({ where: { id: l.statusId } });
        if (status?.category === 'open' || status?.category === 'qualified') {
          if (!l.firstContactedAt) {
            const mix = await this.firstContactMix(tx, now);
            items.push(
              suggest(
                'first_contact',
                'first_contact',
                mix?.type ?? 'call',
                mix ? { cases: mix.cases } : {},
                mix !== null,
              ),
            );
          } else if (!l.nextActivityAt) {
            items.push(suggest('schedule_follow_up', 'schedule_follow_up', 'call', {}, false));
          }
          const idle = idleSince(l.lastInteractionAt, l.createdAt);
          if (idle !== null && l.firstContactedAt)
            items.push(
              suggest(
                `reengage:${(l.lastInteractionAt ?? l.createdAt).toISOString().slice(0, 10)}`,
                'reengage',
                'call',
                { days: idle },
                false,
              ),
            );
        }
      } else {
        const o = await this.opportunities.load(tx, ctx, id);
        if (o.status === 'open') {
          const proposals = await tx.proposal.findMany({
            where: {
              opportunityId: o.id,
              status: 'sent',
              deletedAt: null,
              sentAt: { lt: new Date(now.getTime() - PROPOSAL_FOLLOW_UP_DAYS * DAY_MS) },
            },
            orderBy: { sentAt: 'asc' },
            select: { id: true, number: true, sentAt: true },
            take: 1,
          });
          for (const p of proposals) {
            const days = Math.floor((now.getTime() - (p.sentAt as Date).getTime()) / DAY_MS);
            items.push(
              suggest(
                `proposal:${p.id}:${(p.sentAt as Date).toISOString()}`,
                'proposal_follow_up',
                'call',
                { number: p.number, days },
                false,
              ),
            );
          }
          if (!o.nextActivityAt) {
            const mix = await this.stageMix(tx, o.stageId, now);
            items.push(
              suggest(
                `schedule_next:${o.stageId}`,
                'schedule_next',
                mix?.type ?? 'task',
                mix ? { cases: mix.cases } : {},
                mix !== null,
              ),
            );
          }
          const idle = idleSince(o.lastInteractionAt, o.createdAt);
          if (idle !== null)
            items.push(
              suggest(
                `reengage:${(o.lastInteractionAt ?? o.createdAt).toISOString().slice(0, 10)}`,
                'reengage',
                'call',
                { days: idle },
                false,
              ),
            );
        }
      }

      if (items.length === 0) return { items };
      const dismissed = await tx.suggestionDismissal.findMany({
        where: {
          entityType: entity,
          entityId: id,
          expiresAt: { gt: now },
          key: { in: items.map((i) => i.key) },
        },
        select: { key: true },
      });
      const hidden = new Set(dismissed.map((d) => d.key));
      return { items: items.filter((i) => !hidden.has(i.key)).slice(0, 3) };
    });
  }

  async dismiss(input: DismissSuggestion): Promise<void> {
    const ctx = this.access.current();
    await this.tenantDb.run(async (tx) => {
      // Descartar afecta a todos los que ven el registro: hace falta poder editarlo.
      if (input.entity === 'lead') await this.leads.load(tx, ctx, input.id, 'leads.edit');
      else await this.opportunities.load(tx, ctx, input.id, 'opportunities.edit');
      const now = this.clock.now();
      const expiresAt = new Date(now.getTime() + DISMISS_DAYS * DAY_MS);
      await tx.suggestionDismissal.upsert({
        where: {
          organizationId_entityType_entityId_key: {
            organizationId: currentOrganizationId(),
            entityType: input.entity,
            entityId: input.id,
            key: input.key,
          },
        },
        create: {
          id: newId(),
          organizationId: currentOrganizationId(),
          entityType: input.entity,
          entityId: input.id,
          key: input.key,
          dismissedBy: ctx.memberId,
          dismissedAt: now,
          expiresAt,
        },
        update: { dismissedBy: ctx.memberId, dismissedAt: now, expiresAt },
      });
    });
  }

  /** Tipo de la primera actividad completada de los leads convertidos en el último año. */
  private async firstContactMix(
    tx: Tx,
    now: Date,
  ): Promise<{ type: ActivityType; cases: number } | null> {
    const since = new Date(now.getTime() - 365 * DAY_MS);
    const rows = await tx.$queryRaw<{ type: ActivityType; n: number }[]>`
      SELECT type, count(*)::int AS n FROM (
        SELECT DISTINCT ON (al.lead_id) a.type
          FROM activity a
          JOIN activity_link al ON al.activity_id = a.id
          JOIN lead l ON l.id = al.lead_id
          JOIN lead_status s ON s.id = l.status_id
         WHERE s.category = 'converted' AND l.converted_at > ${since}
           AND a.status = 'completed' AND a.deleted_at IS NULL
         ORDER BY al.lead_id, a.completed_at
      ) t GROUP BY type ORDER BY n DESC`;
    const total = rows.reduce((n, r) => n + r.n, 0);
    const top = rows[0];
    return top && total >= MIN_SAMPLE.activityMix ? { type: top.type, cases: total } : null;
  }

  /** Tipo de actividad más frecuente en los 14 días previos a que una oportunidad avanzara de etapa. */
  private async stageMix(
    tx: Tx,
    stageId: string,
    now: Date,
  ): Promise<{ type: ActivityType; cases: number } | null> {
    const since = new Date(now.getTime() - 365 * DAY_MS);
    const rows = await tx.$queryRaw<{ type: ActivityType; n: number; cases: number }[]>`
      SELECT a.type, count(*)::int AS n, count(DISTINCT h.opportunity_id)::int AS cases
        FROM opportunity_stage_history h
        JOIN pipeline_stage ts ON ts.id = h.to_stage_id AND ts.category <> 'lost'
        JOIN activity_link al ON al.opportunity_id = h.opportunity_id
        JOIN activity a ON a.id = al.activity_id
       WHERE h.from_stage_id = ${stageId}::uuid AND h.changed_at > ${since}
         AND a.status = 'completed' AND a.deleted_at IS NULL
         AND a.completed_at BETWEEN h.changed_at - interval '14 days' AND h.changed_at
       GROUP BY a.type ORDER BY n DESC`;
    const cases = rows.reduce((m, r) => Math.max(m, r.cases), 0);
    const top = rows[0];
    return top && cases >= MIN_SAMPLE.activityMix ? { type: top.type, cases } : null;
  }

  // ── Umbrales ─────────────────────────────────────────────────
  settings(): Promise<IntelligenceSettings> {
    return this.tenantDb.run((tx) => this.settingsIn(tx));
  }

  async updateSettings(input: IntelligenceSettings): Promise<IntelligenceSettings> {
    const organizationId = requestContext.require().organizationId;
    if (!organizationId) throw new AppError(ErrorCode.forbidden);
    const saved = await this.tenantDb.run(async (tx) => {
      const before = await this.settingsIn(tx);
      await tx.orgSettings.update({
        where: { organizationId: currentOrganizationId() },
        data: { intelligence: input, version: { increment: 1 } },
      });
      const changes = Object.fromEntries(
        (Object.keys(input) as (keyof IntelligenceSettings)[])
          .filter((k) => before[k] !== input[k])
          .map((k) => [k, { from: before[k], to: input[k] }]),
      );
      await this.audit.record(tx, {
        category: 'automation',
        action: 'settings.intelligence_updated',
        entityType: 'settings',
        entityId: currentOrganizationId(),
        changes,
      });
      return input;
    });
    // Los umbrales cambian prioridades y riesgos: se recalcula en segundo plano.
    await this.queues
      .get(QueueName.maintenance)
      .add(ORG_JOB, { organizationId })
      .catch((err: unknown) => this.logger.warn({ err }, 'No se encoló el recálculo'));
    return saved;
  }

  private async settingsIn(tx: Tx): Promise<IntelligenceSettings> {
    const s = await tx.orgSettings.findFirst({ select: { intelligence: true } });
    return settingsOf(s?.intelligence);
  }
}

function suggest(
  key: string,
  action: NextActionDto['action'],
  activityType: ActivityType,
  params: Record<string, number | string>,
  fromHistory: boolean,
): NextActionDto {
  return { key, action, activityType, params, fromHistory };
}
