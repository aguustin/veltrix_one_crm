import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import {
  AUTOMATION_LIMITS,
  AutomationOptionsSchema,
  DomainEventType,
  type AutomationAction,
  type AutomationEntity,
  type AutomationTrigger,
  type FilterItem,
  type PermissionKey,
} from '@crm/contracts';
import type { AutomationRule, AutomationRuleVersion, DomainEvent, Prisma } from '@crm/db';
import { localDate, localTime, newId, startOfDay, type Clock } from '@crm/shared';
import type { Job } from 'bullmq';
import { CLOCK } from '../../core/clock/clock';
import { requestContext, type RequestContext } from '../../core/context/request-context';
import { onCommit, type Tx } from '../../core/db/prisma.service';
import { SystemDb } from '../../core/db/system-db';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { ConsumerRegistry } from '../../core/outbox/consumer-registry';
import { JobRegistry } from '../../core/queue/job-registry';
import { QueueService } from '../../core/queue/queue.service';
import { QueueName } from '../../core/queue/queues';
import { Scheduler } from '../../core/queue/scheduler';
import { AccessService } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { Notifier } from '../notifications/notifier';
import { AutomationActions } from './automation-actions';
import { actionPermissions, recordPermissions } from './automation-permissions';
import { AutomationRecords } from './automation-records';

const RUN_JOB = 'automation.run';
const STEPS_SWEEP = 'automation.sweep-steps';
const STEPS_ORG = 'automation.steps-org';
const TIMED_SWEEP = 'automation.sweep-timed';
const TIMED_ORG = 'automation.timed-org';
const BATCH = 200;
const MINUTE_MS = 60_000;

interface RunJob {
  organizationId: string;
  runId: string;
}
interface OrgJob {
  organizationId: string;
}

/** Lo que pasó, traducido a lo que un disparador puede esperar. */
interface Signal {
  entity: AutomationEntity;
  id: string;
  kind:
    | 'created'
    | 'updated'
    | 'owner_changed'
    | 'status_changed'
    | 'stage_changed'
    | 'activity_overdue'
    | 'proposal_event'
    | 'priority_changed'
    | 'risk_flagged';
  fields?: string[];
  to?: string;
  event?: 'sent' | 'accepted' | 'declined';
}

type Rule = AutomationRule & { current: AutomationRuleVersion };

const ENTITY_PREFIX: Record<string, AutomationEntity> = {
  lead: 'lead',
  party: 'party',
  opportunity: 'opportunity',
  service: 'service',
};

/** Mensaje de error legible y estable para el historial. */
export function errorText(e: unknown): string {
  if (e instanceof AppError) {
    const fields = (e.fieldErrors ?? []).map((f) => `${f.path}:${f.code}`).join(', ');
    return (fields ? `${e.code} (${fields})` : e.code).slice(0, 2000);
  }
  return (e instanceof Error ? e.message : String(e)).slice(0, 2000);
}

/** ¿El disparador de la regla espera esta señal? */
export function triggerMatches(trigger: AutomationTrigger, s: Signal): boolean {
  switch (trigger.type) {
    case 'created':
    case 'updated':
    case 'owner_changed':
    case 'activity_overdue':
      return trigger.type === s.kind;
    case 'field_changed':
      return (
        s.kind === 'updated' &&
        (s.fields ?? []).includes(
          trigger.field.startsWith('cf:')
            ? `customFields.${trigger.field.slice(3)}`
            : trigger.field,
        )
      );
    case 'status_changed':
      return (
        s.kind === 'status_changed' && (trigger.to.length === 0 || trigger.to.includes(s.to ?? ''))
      );
    case 'stage_changed':
      return (
        s.kind === 'stage_changed' &&
        (trigger.stageIds.length === 0 || trigger.stageIds.includes(s.to ?? ''))
      );
    case 'proposal_event':
      return s.kind === 'proposal_event' && s.event === trigger.event;
    case 'priority_changed':
      return (
        s.kind === 'priority_changed' &&
        (trigger.to.length === 0 || trigger.to.includes(s.to as 'high' | 'medium' | 'low'))
      );
    case 'risk_flagged':
      return s.kind === 'risk_flagged';
    case 'date_relative':
    case 'schedule':
      return false;
  }
}

/**
 * Motor de reglas (E11, docs/arquitectura.md §12). Los eventos de dominio crean ejecuciones
 * únicas por (versión, disparo, registro): un reintento no repite nada. Cada paso corre en su
 * transacción y cambia de estado junto con su efecto. Salvaguardas: profundidad de encadenamiento,
 * ejecuciones por registro y día, acciones por minuto y pase a "con errores" tras fallos seguidos.
 */
@Injectable()
export class AutomationEngine implements OnModuleInit {
  private readonly logger = new Logger(AutomationEngine.name);

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly systemDb: SystemDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly notifier: Notifier,
    private readonly records: AutomationRecords,
    private readonly actions: AutomationActions,
    private readonly consumers: ConsumerRegistry,
    private readonly jobs: JobRegistry,
    private readonly queues: QueueService,
    private readonly scheduler: Scheduler,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    this.notifier.registerAutomations(async (tx, ctx, ids) => {
      if (ids.length === 0 || ctx.permissions['automations.view'].scope === 'none')
        return new Map();
      const rules = await tx.automationRule.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true },
      });
      return new Map(
        rules.map((r) => [r.id, { kind: 'automation' as const, id: r.id, name: r.name }]),
      );
    });

    this.consumers.register({
      name: 'automation.triggers',
      eventTypes: [
        DomainEventType.leadCreated,
        DomainEventType.leadUpdated,
        DomainEventType.leadOwnerChanged,
        DomainEventType.leadStatusChanged,
        DomainEventType.leadPriorityChanged,
        DomainEventType.partyCreated,
        DomainEventType.partyUpdated,
        DomainEventType.partyOwnerChanged,
        DomainEventType.opportunityCreated,
        DomainEventType.opportunityUpdated,
        DomainEventType.opportunityOwnerChanged,
        DomainEventType.opportunityRiskFlagged,
        DomainEventType.opportunityStageChanged,
        DomainEventType.opportunityWon,
        DomainEventType.opportunityLost,
        DomainEventType.opportunityReopened,
        DomainEventType.serviceCreated,
        DomainEventType.serviceUpdated,
        DomainEventType.serviceStatusChanged,
        DomainEventType.activityOverdue,
        DomainEventType.proposalSent,
        DomainEventType.proposalAccepted,
        DomainEventType.proposalDeclined,
      ],
      handle: (event, tx) => this.onEvent(event, tx),
    });

    this.jobs.register(QueueName.automations, RUN_JOB, (job: Job) => {
      const { organizationId, runId } = job.data as RunJob;
      return this.processRun(organizationId, runId);
    });

    this.scheduler.register({
      id: 'automation-steps',
      queue: QueueName.automations,
      jobName: STEPS_SWEEP,
      everyMs: MINUTE_MS,
    });
    this.jobs.register(QueueName.automations, STEPS_SWEEP, () => this.fanOut('steps', STEPS_ORG));
    this.jobs.register(QueueName.automations, STEPS_ORG, (job: Job) =>
      this.sweepSteps((job.data as OrgJob).organizationId),
    );

    this.scheduler.register({
      id: 'automation-timed',
      queue: QueueName.automations,
      jobName: TIMED_SWEEP,
      everyMs: 10 * MINUTE_MS,
    });
    this.jobs.register(QueueName.automations, TIMED_SWEEP, () => this.fanOut('timed', TIMED_ORG));
    this.jobs.register(QueueName.automations, TIMED_ORG, (job: Job) =>
      this.sweepTimed((job.data as OrgJob).organizationId),
    );
  }

  // ── Disparo por eventos ─────────────────────────────────────
  private async onEvent(event: DomainEvent, tx: Tx): Promise<void> {
    const signals = await this.signals(tx, event);
    if (signals.length === 0) return;
    const rules = await this.activeRules(tx, [...new Set(signals.map((s) => s.entity))]);
    const created: string[] = [];
    for (const rule of rules) {
      const trigger = rule.current.trigger as unknown as AutomationTrigger;
      for (const s of signals) {
        if (s.entity !== rule.entityType || !triggerMatches(trigger, s)) continue;
        const id = await this.createRun(tx, rule, `event:${event.id}`, s.id, event.automationDepth);
        if (id) created.push(id);
      }
    }
    this.enqueue(event.organizationId, created);
  }

  /** Crea la ejecución (única por versión, disparo y registro). Corta las cadenas profundas. */
  private async createRun(
    tx: Tx,
    rule: Rule,
    triggerKey: string,
    entityId: string,
    depth: number,
  ): Promise<string | null> {
    const id = newId();
    const tooDeep = depth >= AUTOMATION_LIMITS.depth;
    const { count } = await tx.automationRun.createMany({
      data: [
        {
          id,
          organizationId: rule.organizationId,
          ruleId: rule.id,
          ruleVersionId: rule.current.id,
          triggerKey,
          entityType: rule.entityType,
          entityId,
          depth: Math.min(depth, 10),
          ...(tooDeep
            ? {
                status: 'failed' as const,
                error: { code: 'depth', message: `depth ${depth} >= ${AUTOMATION_LIMITS.depth}` },
                finishedAt: this.clock.now(),
              }
            : {}),
        },
      ],
      skipDuplicates: true,
    });
    if (count === 0) return null;
    if (tooDeep) {
      // Una cadena de reglas que se disparan entre sí: la regla deja de correr hasta que la revisen.
      await this.markErrored(tx, rule.id, 'depth');
      return null;
    }
    return id;
  }

  private enqueue(organizationId: string, runIds: string[]): void {
    if (runIds.length === 0) return;
    onCommit(() => {
      void this.queues
        .get(QueueName.automations)
        .addBulk(
          runIds.map((runId) => ({
            name: RUN_JOB,
            data: { organizationId, runId } satisfies RunJob,
            opts: { jobId: `run-${runId}` },
          })),
        )
        .catch((e: unknown) => this.logger.warn(`No se encolaron ejecuciones: ${errorText(e)}`));
    });
  }

  /** Ejecuciones para registros existentes (al activar) o por fecha y programación. */
  async createRuns(tx: Tx, rule: Rule, triggerKey: string, entityIds: string[]): Promise<number> {
    const existing = new Set(
      (
        await tx.automationRun.findMany({
          where: { ruleVersionId: rule.current.id, triggerKey, entityId: { in: entityIds } },
          select: { entityId: true },
        })
      ).map((r) => r.entityId),
    );
    const fresh = entityIds.filter((id) => !existing.has(id));
    const rows = fresh.map((entityId) => ({
      id: newId(),
      organizationId: rule.organizationId,
      ruleId: rule.id,
      ruleVersionId: rule.current.id,
      triggerKey,
      entityType: rule.entityType,
      entityId,
    }));
    if (rows.length === 0) return 0;
    await tx.automationRun.createMany({ data: rows, skipDuplicates: true });
    this.enqueue(
      rule.organizationId,
      rows.map((r) => r.id),
    );
    return rows.length;
  }

  private async signals(tx: Tx, event: DomainEvent): Promise<Signal[]> {
    const p = (event.payload ?? {}) as Record<string, unknown>;
    const [prefix, verb] = event.eventType.split('.') as [string, string];
    const id = event.entityId;
    const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

    if (event.eventType === DomainEventType.activityOverdue) {
      const links = await tx.activityLink.findMany({
        where: { activityId: id },
        select: { leadId: true, partyId: true, opportunityId: true },
      });
      return links.flatMap((l): Signal[] => [
        ...(l.leadId
          ? [{ entity: 'lead' as const, id: l.leadId, kind: 'activity_overdue' as const }]
          : []),
        ...(l.partyId
          ? [{ entity: 'party' as const, id: l.partyId, kind: 'activity_overdue' as const }]
          : []),
        ...(l.opportunityId
          ? [
              {
                entity: 'opportunity' as const,
                id: l.opportunityId,
                kind: 'activity_overdue' as const,
              },
            ]
          : []),
      ]);
    }
    if (prefix === 'proposal') {
      const opportunityId = str(p.opportunityId);
      if (!opportunityId) return [];
      return [
        {
          entity: 'opportunity',
          id: opportunityId,
          kind: 'proposal_event',
          event: verb as Signal['event'],
        },
      ];
    }
    const entity = ENTITY_PREFIX[prefix];
    if (!entity) return [];
    switch (verb) {
      case 'created':
        return [{ entity, id, kind: 'created' }];
      case 'owner_changed':
        return [{ entity, id, kind: 'owner_changed' }];
      case 'updated': {
        const fields = Array.isArray(p.fields) ? (p.fields as string[]) : [];
        const out: Signal[] = [{ entity, id, kind: 'updated', fields }];
        if (entity === 'party' && fields.includes('relationshipStatus')) {
          const party = await tx.party.findFirst({
            where: { id },
            select: { relationshipStatus: true },
          });
          if (party) out.push({ entity, id, kind: 'status_changed', to: party.relationshipStatus });
        }
        return out;
      }
      case 'status_changed':
        return [
          { entity, id, kind: 'status_changed', ...(str(p.to) ? { to: str(p.to) as string } : {}) },
        ];
      case 'stage_changed':
        return [
          { entity, id, kind: 'stage_changed', ...(str(p.to) ? { to: str(p.to) as string } : {}) },
        ];
      case 'won':
      case 'lost':
        return [{ entity, id, kind: 'status_changed', to: verb }];
      // E18 (D36).
      case 'priority_changed':
        return [{ entity, id, kind: 'priority_changed', ...(str(p.to) ? { to: str(p.to) as string } : {}) }];
      case 'risk_flagged':
        return [{ entity, id, kind: 'risk_flagged' }];
      case 'reopened':
        return [{ entity, id, kind: 'status_changed', to: 'open' }];
      default:
        return [];
    }
  }

  private async activeRules(tx: Tx, entities: AutomationEntity[], timed = false): Promise<Rule[]> {
    const rules = await tx.automationRule.findMany({
      where: {
        status: 'active',
        deletedAt: null,
        entityType: { in: entities },
        currentVersionId: { not: null },
      },
    });
    if (rules.length === 0) return [];
    const versions = await tx.automationRuleVersion.findMany({
      where: { id: { in: rules.map((r) => r.currentVersionId as string) } },
    });
    const byId = new Map(versions.map((v) => [v.id, v]));
    return rules
      .map((r) => ({
        ...r,
        current: byId.get(r.currentVersionId as string) as AutomationRuleVersion,
      }))
      .filter((r) => {
        if (!r.current) return false;
        const type = (r.current.trigger as unknown as AutomationTrigger).type;
        return timed === (type === 'date_relative' || type === 'schedule');
      });
  }

  // ── Ejecución ───────────────────────────────────────────────
  private system(organizationId: string, id: string): RequestContext {
    return { requestId: `automation:${id}`, actorType: 'system', organizationId };
  }

  /** Prepara la ejecución (una vez) y corre los pasos sin demora. Seguro ante reintentos. */
  async processRun(organizationId: string, runId: string): Promise<void> {
    const due = await requestContext.run(this.system(organizationId, runId), () =>
      this.tenantDb.run((tx) => this.prepare(tx, runId), { organizationId, timeoutMs: 60_000 }),
    );
    for (const stepId of due) await this.runStep(organizationId, stepId);
    if (due.length === 0) await this.finishRun(organizationId, runId);
  }

  private async prepare(tx: Tx, runId: string): Promise<string[]> {
    await tx.$queryRaw`SELECT id FROM automation_run WHERE id = ${runId}::uuid FOR UPDATE`;
    const run = await tx.automationRun.findUnique({ where: { id: runId } });
    if (!run) return [];
    const now = this.clock.now();
    if (run.status === 'running') return this.dueSteps(tx, { runId }, now);
    if (run.status !== 'queued') return [];

    const skip = async (reason: string) => {
      await tx.automationRun.update({
        where: { id: runId },
        data: { status: 'skipped', skipReason: reason, finishedAt: now },
      });
      return [];
    };
    const rule = await tx.automationRule.findUnique({ where: { id: run.ruleId } });
    const version = await tx.automationRuleVersion.findUnique({ where: { id: run.ruleVersionId } });
    if (!rule || !version || rule.deletedAt || rule.status !== 'active')
      return skip('rule_inactive');
    const actions = version.actions as unknown as AutomationAction[];
    const conditions = version.conditions as unknown as FilterItem[];
    const options = AutomationOptionsSchema.parse(version.options ?? {});

    // Una regla no hace lo que su creador ya no puede hacer.
    const needed = new Set<PermissionKey>(['automations.manage']);
    for (const a of actions) for (const k of actionPermissions(rule.entityType, a)) needed.add(k);
    const owner = await this.access.load(tx, rule.ownerId).catch(() => null);
    if (!owner?.role || [...needed].some((k) => !this.access.has(owner, k))) {
      await this.pause(tx, rule.id, 'owner_without_permission');
      return skip('owner_without_permission');
    }

    const record = await this.records.load(tx, rule.entityType, run.entityId);
    if (!record) return skip('record_gone');
    const target = { ownerId: record.ownerId, teamId: record.teamId };
    for (const a of actions) {
      for (const k of recordPermissions(rule.entityType, a)) {
        if (!this.access.allows(owner, k, target)) return skip('outside_scope');
      }
    }

    const { timezone } = await tx.orgSettings.findFirstOrThrow({ select: { timezone: true } });
    const today = startOfDay(localDate(now, timezone), timezone);
    const runsToday = await tx.automationRun.count({
      where: {
        ruleId: rule.id,
        entityId: run.entityId,
        status: { in: ['running', 'succeeded', 'failed'] },
        startedAt: { gte: today },
      },
    });
    if (runsToday >= options.maxRunsPerRecordPerDay) return skip('daily_limit');

    const ok = await this.records.matches(tx, rule.entityType, run.entityId, conditions, {
      memberId: rule.ownerId,
      now,
      timezone,
    });
    if (!ok) return skip('conditions');

    await tx.automationRunStep.createMany({
      data: actions.map((a, i) => ({
        id: newId(),
        organizationId: run.organizationId,
        runId,
        stepIndex: i,
        actionType: a.type,
        dueAt: new Date(now.getTime() + (a.delayMinutes ?? 0) * MINUTE_MS),
      })),
      skipDuplicates: true,
    });
    await tx.automationRun.update({
      where: { id: runId },
      data: { status: 'running', startedAt: now },
    });
    await tx.automationRule.update({ where: { id: rule.id }, data: { lastRunAt: now } });
    return this.dueSteps(tx, { runId }, now);
  }

  private async dueSteps(tx: Tx, where: Prisma.AutomationRunStepWhereInput, now: Date) {
    const steps = await tx.automationRunStep.findMany({
      where: { ...where, status: 'pending', dueAt: { lte: now } },
      orderBy: [{ dueAt: 'asc' }, { stepIndex: 'asc' }],
      select: { id: true },
      take: BATCH,
    });
    return steps.map((s) => s.id);
  }

  /** Un paso, en su transacción: el efecto y el cambio de estado se confirman juntos. */
  async runStep(organizationId: string, stepId: string): Promise<void> {
    const opts = { organizationId, timeoutMs: 60_000 };
    const meta = await requestContext.run(this.system(organizationId, stepId), () =>
      this.tenantDb.run(async (tx) => {
        const step = await tx.automationRunStep.findUnique({ where: { id: stepId } });
        if (!step || step.status !== 'pending') return null;
        const run = await tx.automationRun.findUniqueOrThrow({ where: { id: step.runId } });
        const rule = await tx.automationRule.findUniqueOrThrow({ where: { id: run.ruleId } });
        return { step, run, rule };
      }, opts),
    );
    if (!meta) return;
    const { run, rule } = meta;
    const ctx: RequestContext = {
      requestId: `automation:${stepId}`,
      actorType: 'automation',
      actorId: rule.id,
      organizationId,
      automation: { ruleId: rule.id, depth: run.depth + 1 },
    };
    let finished = true;
    try {
      finished = await requestContext.run(ctx, () =>
        this.tenantDb.run(async (tx) => {
          const locked = await tx.$queryRaw<{ id: string }[]>`
            SELECT id FROM automation_run_step
             WHERE id = ${stepId}::uuid AND status = 'pending' FOR UPDATE SKIP LOCKED`;
          if (locked.length === 0) return false;
          const now = this.clock.now();
          const finish = (status: 'succeeded' | 'skipped', result: Record<string, unknown>) =>
            tx.automationRunStep.update({
              where: { id: stepId },
              data: {
                status,
                result: result as Prisma.InputJsonObject,
                attempts: { increment: 1 },
                finishedAt: now,
              },
            });
          const current = await tx.automationRule.findUnique({ where: { id: rule.id } });
          if (!current || current.deletedAt || current.status !== 'active') {
            await finish('skipped', { reason: 'rule_inactive' });
            return true;
          }
          // 500 acciones por minuto por organización: lo que pase del límite espera un minuto.
          const recent = await tx.automationRunStep.count({
            where: {
              finishedAt: { gt: new Date(now.getTime() - MINUTE_MS) },
              status: { in: ['succeeded', 'failed'] },
            },
          });
          if (recent >= AUTOMATION_LIMITS.actionsPerMinute) {
            await tx.automationRunStep.update({
              where: { id: stepId },
              data: { dueAt: new Date(now.getTime() + MINUTE_MS) },
            });
            return false;
          }
          const version = await tx.automationRuleVersion.findUniqueOrThrow({
            where: { id: run.ruleVersionId },
          });
          const action = (version.actions as unknown as AutomationAction[])[meta.step.stepIndex];
          const record = await this.records.load(tx, run.entityType, run.entityId);
          if (!action || !record) {
            await finish('skipped', { reason: record ? 'action_gone' : 'record_gone' });
            return true;
          }
          const { timezone } = await tx.orgSettings.findFirstOrThrow({
            select: { timezone: true },
          });
          const outcome = await this.actions.execute(tx, action, {
            ruleId: rule.id,
            ownerId: rule.ownerId,
            record,
            key: stepId,
            timezone,
            now,
          });
          await finish(outcome.status, outcome.result);
          return true;
        }, opts),
      );
    } catch (e) {
      const message = errorText(e);
      this.logger.warn(`Paso ${stepId} de la regla ${rule.id} falló: ${message}`);
      await requestContext.run(this.system(organizationId, stepId), () =>
        this.tenantDb.run(
          (tx) =>
            tx.automationRunStep.updateMany({
              where: { id: stepId, status: 'pending' },
              data: {
                status: 'failed',
                error: message,
                attempts: { increment: 1 },
                finishedAt: this.clock.now(),
              },
            }),
          opts,
        ),
      );
    }
    if (finished) await this.finishRun(organizationId, run.id);
  }

  /** Cierra la ejecución cuando no quedan pasos pendientes y lleva la cuenta de fallos de la regla. */
  async finishRun(organizationId: string, runId: string): Promise<void> {
    await requestContext.run(this.system(organizationId, runId), () =>
      this.tenantDb.run(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM automation_run WHERE id = ${runId}::uuid FOR UPDATE`;
          const run = await tx.automationRun.findUnique({ where: { id: runId } });
          if (!run || run.status !== 'running') return;
          const steps = await tx.automationRunStep.findMany({
            where: { runId },
            select: { status: true, error: true, actionType: true },
            orderBy: { stepIndex: 'asc' },
          });
          if (steps.some((s) => s.status === 'pending')) return;
          const failed = steps.find((s) => s.status === 'failed');
          await tx.automationRun.update({
            where: { id: runId },
            data: {
              status: failed ? 'failed' : 'succeeded',
              finishedAt: this.clock.now(),
              ...(failed
                ? {
                    error: {
                      code: 'step_failed',
                      action: failed.actionType,
                      message: failed.error,
                    },
                  }
                : {}),
            },
          });
          if (!failed) {
            await tx.automationRule.updateMany({
              where: { id: run.ruleId, consecutiveFailures: { gt: 0 } },
              data: { consecutiveFailures: 0 },
            });
            return;
          }
          const rule = await tx.automationRule.update({
            where: { id: run.ruleId },
            data: { consecutiveFailures: { increment: 1 } },
          });
          if (
            rule.consecutiveFailures >= AUTOMATION_LIMITS.failuresToError &&
            rule.status === 'active'
          ) {
            await this.markErrored(tx, rule.id, 'failures');
          }
        },
        { organizationId, timeoutMs: 30_000 },
      ),
    );
  }

  /** "Con errores": deja de correr y se avisa a su creador. */
  async markErrored(tx: Tx, ruleId: string, reason: string): Promise<void> {
    const { count } = await tx.automationRule.updateMany({
      where: { id: ruleId, status: 'active' },
      data: { status: 'errored', pausedReason: reason, version: { increment: 1 } },
    });
    if (count === 0) return;
    const rule = await tx.automationRule.findUniqueOrThrow({ where: { id: ruleId } });
    await this.audit.record(tx, {
      category: 'automation',
      action: 'automation_rule.errored',
      entityType: 'automation_rule',
      entityId: ruleId,
      context: { reason },
    });
    await this.notifier.notify(tx, {
      type: 'automation_errored',
      titleKey: 'automation_errored',
      recipientId: rule.ownerId,
      automationRuleId: ruleId,
      params: { reason },
      dedupeKey: `automation_errored:${ruleId}:${rule.version}`,
    });
  }

  async pause(tx: Tx, ruleId: string, reason: string): Promise<void> {
    const { count } = await tx.automationRule.updateMany({
      where: { id: ruleId, status: 'active' },
      data: { status: 'paused', pausedReason: reason, version: { increment: 1 } },
    });
    if (count === 0) return;
    const rule = await tx.automationRule.findUniqueOrThrow({ where: { id: ruleId } });
    await this.audit.record(tx, {
      category: 'automation',
      action: 'automation_rule.paused',
      entityType: 'automation_rule',
      entityId: ruleId,
      context: { reason },
    });
    await this.notifier.notify(tx, {
      type: 'automation_errored',
      titleKey: 'automation_paused',
      recipientId: rule.ownerId,
      automationRuleId: ruleId,
      params: { reason },
      dedupeKey: `automation_paused:${ruleId}:${rule.version}`,
    });
  }

  // ── Barridos ────────────────────────────────────────────────
  private async fanOut(
    kind: 'steps' | 'timed',
    jobName: string,
  ): Promise<{ organizations: number }> {
    const now = this.clock.now();
    const orgs = await this.systemDb.organizationsWithAutomationWork(kind, now);
    const bucket = Math.floor(now.getTime() / MINUTE_MS);
    await this.queues.get(QueueName.automations).addBulk(
      orgs.map((organizationId) => ({
        name: jobName,
        data: { organizationId } satisfies OrgJob,
        opts: { jobId: `${kind}-${organizationId}-${bucket}` },
      })),
    );
    return { organizations: orgs.length };
  }

  /** Pasos con demora vencidos y ejecuciones cuyo job se perdió. */
  async sweepSteps(organizationId: string): Promise<{ steps: number; runs: number }> {
    const now = this.clock.now();
    const { steps, runs } = await requestContext.run(this.system(organizationId, 'sweep'), () =>
      this.tenantDb.run(
        async (tx) => ({
          steps: await this.dueSteps(tx, {}, now),
          runs: (
            await tx.automationRun.findMany({
              where: {
                status: 'queued',
                createdAt: { lte: new Date(now.getTime() - 2 * MINUTE_MS) },
              },
              select: { id: true },
              take: BATCH,
            })
          ).map((r) => r.id),
        }),
        { organizationId },
      ),
    );
    for (const runId of runs) await this.processRun(organizationId, runId);
    for (const stepId of steps) await this.runStep(organizationId, stepId);
    return { steps: steps.length, runs: runs.length };
  }

  /** Reglas por fecha relativa y programadas: una ejecución por registro y día. */
  async sweepTimed(organizationId: string): Promise<{ runs: number }> {
    const now = this.clock.now();
    const ruleIds = await requestContext.run(this.system(organizationId, 'timed'), () =>
      this.tenantDb.run(
        async (tx) =>
          (await this.activeRules(tx, ['lead', 'party', 'opportunity', 'service'], true)).map(
            (r) => r.id,
          ),
        { organizationId },
      ),
    );
    let runs = 0;
    for (const ruleId of ruleIds) {
      try {
        runs += await requestContext.run(this.system(organizationId, ruleId), () =>
          this.tenantDb.run((tx) => this.timedRule(tx, ruleId, now), {
            organizationId,
            timeoutMs: 120_000,
          }),
        );
      } catch (e) {
        this.logger.warn(`Regla programada ${ruleId}: ${errorText(e)}`);
      }
    }
    return { runs };
  }

  private async timedRule(tx: Tx, ruleId: string, now: Date): Promise<number> {
    const rule = (
      await this.activeRules(tx, ['lead', 'party', 'opportunity', 'service'], true)
    ).find((r) => r.id === ruleId);
    if (!rule) return 0;
    const trigger = rule.current.trigger as unknown as AutomationTrigger;
    const { timezone } = await tx.orgSettings.findFirstOrThrow({ select: { timezone: true } });
    const today = localDate(now, timezone);
    const conditions = rule.current.conditions as unknown as FilterItem[];
    const where = await this.records.where(tx, rule.entityType, conditions, {
      memberId: rule.ownerId,
      now,
      timezone,
    });
    let key: string;
    let scope: Record<string, unknown>;
    if (trigger.type === 'date_relative') {
      const due = await this.records.dueOn(
        tx,
        rule.entityType,
        trigger.field,
        trigger.offsetDays,
        today,
        timezone,
      );
      scope = Array.isArray(due) ? { id: { in: due } } : due;
      key = `date:${today}`;
    } else if (trigger.type === 'schedule') {
      const weekday = new Date(`${today}T00:00:00Z`).getUTCDay() || 7;
      const hour = Number(localTime(now, timezone).slice(0, 2));
      if (hour < trigger.hour) return 0;
      if (trigger.frequency === 'weekly' && weekday !== trigger.weekday) return 0;
      scope = {};
      key = `schedule:${today}`;
    } else {
      return 0;
    }
    const ids = await this.records.ids(
      tx,
      rule.entityType,
      { AND: [where, scope] },
      AUTOMATION_LIMITS.existingRecords + 1,
    );
    if (ids.length > AUTOMATION_LIMITS.existingRecords) {
      await this.pause(tx, rule.id, 'too_many_records');
      return 0;
    }
    return this.createRuns(tx, rule, key, ids);
  }

  /** La regla con su versión vigente (para activar y probar). */
  async ruleWithVersion(tx: Tx, ruleId: string): Promise<Rule | null> {
    const rule = await tx.automationRule.findFirst({ where: { id: ruleId, deletedAt: null } });
    if (!rule?.currentVersionId) return null;
    const current = await tx.automationRuleVersion.findUnique({
      where: { id: rule.currentVersionId },
    });
    return current ? { ...rule, current } : null;
  }
}
