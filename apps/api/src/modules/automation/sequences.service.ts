import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import {
  DomainEventType,
  ErrorCode,
  SequenceStepSchema,
  type AutomationEntity,
  type EnrollmentDto,
  type SaveSequence,
  type SendWindow,
  type SequenceDto,
  type SequenceEntity,
  type SequenceExit,
  type SequenceRow,
  type SequenceStepInput,
} from '@crm/contracts';
import type { Prisma, Sequence, SequenceEnrollment } from '@crm/db';
import { newId, normalizeText, type Clock } from '@crm/shared';
import type { Job } from 'bullmq';
import { CLOCK } from '../../core/clock/clock';
import { requestContext, type RequestContext } from '../../core/context/request-context';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { SystemDb } from '../../core/db/system-db';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { ConsumerRegistry } from '../../core/outbox/consumer-registry';
import { JobRegistry } from '../../core/queue/job-registry';
import { QueueService } from '../../core/queue/queue.service';
import { QueueName } from '../../core/queue/queues';
import { Scheduler } from '../../core/queue/scheduler';
import { AccessService, type AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { LookupsService } from '../customization/lookups.service';
import { AutomationActions, type StepEnv } from './automation-actions';
import { errorText } from './automation-engine';
import { AutomationRecords } from './automation-records';
import { nextSendAt, SequenceEnrollments } from './sequence-enrollments';

const SWEEP = 'automation.sweep-sequences';
const SWEEP_ORG = 'automation.sequences-org';
const MINUTE_MS = 60_000;
const BATCH = 100;

const RECORD_ENTITY: Record<SequenceEntity, AutomationEntity> = {
  lead: 'lead',
  person: 'party',
  opportunity: 'opportunity',
};
const EDIT_PERMISSION = {
  lead: 'leads.edit',
  person: 'customers.edit',
  opportunity: 'opportunities.edit',
} as const;

const invalid = (path: string, code: string) =>
  new AppError(ErrorCode.validationFailed, undefined, [{ path, code }]);

type SequenceWithSteps = Sequence & {
  steps: {
    stepIndex: number;
    waitDays: number;
    businessDays: boolean;
    actionType: string;
    config: Prisma.JsonValue;
  }[];
};

const recordOf = (e: SequenceEnrollment): { entity: SequenceEntity; id: string } =>
  e.leadId
    ? { entity: 'lead', id: e.leadId }
    : e.opportunityId
      ? { entity: 'opportunity', id: e.opportunityId }
      : { entity: 'person', id: e.partyId as string };

/**
 * Secuencias de seguimiento (F11, docs/ux-ui.md §7.13): pasos con espera en días (hábiles o
 * corridos) dentro de una ventana de envío, con salida automática al responder, cambiar de etapa o
 * convertirse. Cada paso corre en su transacción y avanza la inscripción junto con su efecto.
 */
@Injectable()
export class SequencesService implements OnModuleInit {
  private readonly logger = new Logger(SequencesService.name);

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly systemDb: SystemDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly lookups: LookupsService,
    private readonly records: AutomationRecords,
    private readonly actions: AutomationActions,
    private readonly enrollments: SequenceEnrollments,
    private readonly consumers: ConsumerRegistry,
    private readonly jobs: JobRegistry,
    private readonly queues: QueueService,
    private readonly scheduler: Scheduler,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    this.consumers.register({
      name: 'automation.sequence-exits',
      eventTypes: [
        DomainEventType.emailReceived,
        DomainEventType.opportunityStageChanged,
        DomainEventType.leadConverted,
      ],
      handle: (event, tx) => this.onExitEvent(tx, event.eventType, event.entityId, event.payload),
    });
    this.scheduler.register({
      id: 'automation-sequences',
      queue: QueueName.automations,
      jobName: SWEEP,
      everyMs: MINUTE_MS,
    });
    this.jobs.register(QueueName.automations, SWEEP, async () => {
      const now = this.clock.now();
      const orgs = await this.systemDb.organizationsWithAutomationWork('sequences', now);
      const bucket = Math.floor(now.getTime() / MINUTE_MS);
      await this.queues.get(QueueName.automations).addBulk(
        orgs.map((organizationId) => ({
          name: SWEEP_ORG,
          data: { organizationId },
          opts: { jobId: `sequences-${organizationId}-${bucket}` },
        })),
      );
      return { organizations: orgs.length };
    });
    this.jobs.register(QueueName.automations, SWEEP_ORG, (job: Job) =>
      this.sweep((job.data as { organizationId: string }).organizationId),
    );
  }

  // ── Lectura ──────────────────────────────────────────────────
  list(): Promise<{ items: SequenceRow[] }> {
    const ctx = this.access.current();
    this.access.assert(ctx, 'automations.view');
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.sequence.findMany({
        where: { deletedAt: null },
        include: { steps: { orderBy: { stepIndex: 'asc' } } },
        orderBy: [{ nameKey: 'asc' }, { id: 'asc' }],
        take: 500,
      });
      return { items: await this.rows(tx, rows) };
    });
  }

  get(id: string): Promise<SequenceDto> {
    const ctx = this.access.current();
    this.access.assert(ctx, 'automations.view');
    return this.tenantDb.run((tx) => this.detail(tx, ctx, id));
  }

  // ── Edición ──────────────────────────────────────────────────
  save(id: string | null, input: SaveSequence): Promise<SequenceDto> {
    const ctx = this.access.current();
    this.access.assert(ctx, 'automations.manage');
    return this.tenantDb.run(async (tx) => {
      await this.validate(tx, ctx, input);
      const data = {
        name: input.name,
        nameKey: normalizeText(input.name).slice(0, 120),
        exitConditions: input.exitConditions as unknown as Prisma.InputJsonValue,
        sendWindow: input.sendWindow as unknown as Prisma.InputJsonValue,
        ownerId: ctx.memberId as string,
        updatedBy: ctx.memberId,
      };
      let sequenceId = id;
      if (id) {
        const current = await this.lock(tx, id, input.version);
        if (current.entityType !== input.entityType) throw invalid('entityType', 'immutable');
        // Las inscripciones en curso siguen por índice: no puede quedar uno fuera de rango.
        const beyond = await tx.sequenceEnrollment.count({
          where: {
            sequenceId: id,
            status: { in: ['active', 'paused'] },
            currentStep: { gte: input.steps.length },
          },
        });
        if (beyond > 0) throw invalid('steps', 'in_progress_beyond');
        await tx.sequence.update({ where: { id }, data: { ...data, version: { increment: 1 } } });
        await tx.sequenceStep.deleteMany({ where: { sequenceId: id } });
      } else {
        sequenceId = newId();
        await tx.sequence.create({
          data: {
            id: sequenceId,
            organizationId: currentOrganizationId(),
            entityType: input.entityType,
            ...data,
          },
        });
      }
      await tx.sequenceStep.createMany({
        data: input.steps.map((s, i) => {
          const { actionType, waitDays, businessDays, ...config } = s;
          return {
            id: newId(),
            organizationId: currentOrganizationId(),
            sequenceId: sequenceId as string,
            stepIndex: i,
            waitDays,
            businessDays,
            actionType,
            config: config as Prisma.InputJsonObject,
          };
        }),
      });
      await this.record(tx, id ? 'sequence.updated' : 'sequence.created', sequenceId as string, {
        name: input.name,
        steps: input.steps.length,
      });
      return this.detail(tx, ctx, sequenceId as string);
    });
  }

  /** Activar o pausar. Al pausar, las inscripciones en curso esperan; al reactivar, siguen. */
  setStatus(id: string, status: 'active' | 'paused', version: number): Promise<SequenceDto> {
    const ctx = this.access.current();
    this.access.assert(ctx, 'automations.manage');
    return this.tenantDb.run(async (tx) => {
      const seq = await this.lock(tx, id, version);
      if (seq.status !== status) {
        await tx.sequence.update({
          where: { id },
          data: { status, updatedBy: ctx.memberId, version: { increment: 1 } },
        });
        if (status === 'paused') {
          await tx.sequenceEnrollment.updateMany({
            where: { sequenceId: id, status: 'active' },
            data: { status: 'paused' },
          });
        } else {
          const now = this.clock.now();
          await tx.sequenceEnrollment.updateMany({
            where: { sequenceId: id, status: 'paused', nextRunAt: { lt: now } },
            data: { nextRunAt: now },
          });
          await tx.sequenceEnrollment.updateMany({
            where: { sequenceId: id, status: 'paused' },
            data: { status: 'active' },
          });
        }
        await this.record(tx, status === 'active' ? 'sequence.activated' : 'sequence.paused', id);
      }
      return this.detail(tx, ctx, id);
    });
  }

  delete(id: string): Promise<void> {
    const ctx = this.access.current();
    this.access.assert(ctx, 'automations.manage');
    return this.tenantDb.run(async (tx) => {
      await this.lock(tx, id);
      const usedBy = await tx.$queryRaw<{ n: bigint }[]>`
        SELECT count(*) AS n FROM automation_rule r
          JOIN automation_rule_version v ON v.id = r.current_version_id
          CROSS JOIN LATERAL jsonb_array_elements(v.actions) a
         WHERE r.deleted_at IS NULL AND a->>'sequenceId' = ${id}`;
      if (Number(usedBy[0]?.n ?? 0) > 0)
        throw new AppError(ErrorCode.conflict, undefined, [{ path: 'id', code: 'in_use' }]);
      await tx.sequence.update({
        where: { id },
        data: { deletedAt: this.clock.now(), status: 'paused', version: { increment: 1 } },
      });
      await tx.sequenceEnrollment.updateMany({
        where: { sequenceId: id, status: { in: ['active', 'paused'] } },
        data: {
          status: 'exited',
          exitReason: 'sequence_deleted',
          nextRunAt: null,
          finishedAt: this.clock.now(),
        },
      });
      await this.record(tx, 'sequence.deleted', id);
    });
  }

  // ── Inscripciones ────────────────────────────────────────────
  listEnrollments(query: {
    sequenceId?: string | undefined;
    recordId?: string | undefined;
    status?: string | undefined;
  }): Promise<{
    items: EnrollmentDto[];
  }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      if (query.sequenceId) this.access.assert(ctx, 'automations.view');
      const rows = await tx.sequenceEnrollment.findMany({
        where: {
          ...(query.sequenceId ? { sequenceId: query.sequenceId } : {}),
          ...(query.recordId
            ? {
                OR: [
                  { leadId: query.recordId },
                  { partyId: query.recordId },
                  { opportunityId: query.recordId },
                ],
              }
            : {}),
          ...(query.status ? { status: query.status as SequenceEnrollment['status'] } : {}),
        },
        orderBy: [{ enrolledAt: 'desc' }, { id: 'asc' }],
        take: 200,
      });
      return { items: await this.enrollmentDtos(tx, ctx, rows) };
    });
  }

  /** Inscribir desde la ficha: hace falta poder editar el registro. */
  enroll(sequenceId: string, recordId: string): Promise<EnrollmentDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const seq = await tx.sequence.findFirst({ where: { id: sequenceId, deletedAt: null } });
      if (!seq) throw new AppError(ErrorCode.notFound);
      await this.assertRecord(tx, ctx, seq.entityType, recordId);
      const id = await this.enrollments.enrollIn(tx, {
        sequenceId,
        entity: seq.entityType,
        recordId,
        enrolledBy: ctx.memberId as string,
      });
      if (!id)
        throw new AppError(ErrorCode.conflict, undefined, [
          { path: 'recordId', code: 'already_enrolled' },
        ]);
      await this.record(tx, 'sequence.enrolled', sequenceId, { recordId });
      const row = await tx.sequenceEnrollment.findUniqueOrThrow({ where: { id } });
      return (await this.enrollmentDtos(tx, ctx, [row]))[0] as EnrollmentDto;
    });
  }

  exit(enrollmentId: string): Promise<EnrollmentDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const row = await tx.sequenceEnrollment.findUnique({ where: { id: enrollmentId } });
      if (!row) throw new AppError(ErrorCode.notFound);
      const record = recordOf(row);
      await this.assertRecord(tx, ctx, record.entity, record.id);
      await tx.sequenceEnrollment.updateMany({
        where: { id: enrollmentId, status: { in: ['active', 'paused'] } },
        data: {
          status: 'exited',
          exitReason: 'manual',
          nextRunAt: null,
          finishedAt: this.clock.now(),
        },
      });
      await this.record(tx, 'sequence.exited', row.sequenceId, { recordId: record.id });
      const updated = await tx.sequenceEnrollment.findUniqueOrThrow({
        where: { id: enrollmentId },
      });
      return (await this.enrollmentDtos(tx, ctx, [updated]))[0] as EnrollmentDto;
    });
  }

  // ── Ejecución ────────────────────────────────────────────────
  async sweep(organizationId: string): Promise<{ steps: number }> {
    const sys: RequestContext = {
      requestId: `sequences:${organizationId}`,
      actorType: 'system',
      organizationId,
    };
    const due = await requestContext.run(sys, () =>
      this.tenantDb.run(
        (tx) =>
          tx.sequenceEnrollment.findMany({
            where: { status: 'active', nextRunAt: { lte: this.clock.now() } },
            orderBy: { nextRunAt: 'asc' },
            select: { id: true },
            take: BATCH,
          }),
        { organizationId },
      ),
    );
    for (const { id } of due) await this.runStep(organizationId, id);
    return { steps: due.length };
  }

  async runStep(organizationId: string, enrollmentId: string): Promise<void> {
    const opts = { organizationId, timeoutMs: 60_000 };
    const sequenceId = await requestContext.run(
      { requestId: `sequence:${enrollmentId}`, actorType: 'system', organizationId },
      () =>
        this.tenantDb.run(
          async (tx) =>
            (await tx.sequenceEnrollment.findUnique({ where: { id: enrollmentId } }))?.sequenceId,
          opts,
        ),
    );
    if (!sequenceId) return;
    const ctx: RequestContext = {
      requestId: `sequence:${enrollmentId}`,
      actorType: 'automation',
      actorId: sequenceId,
      organizationId,
    };
    try {
      await requestContext.run(ctx, () =>
        this.tenantDb.run(async (tx) => {
          const locked = await tx.$queryRaw<{ id: string }[]>`
            SELECT id FROM sequence_enrollment
             WHERE id = ${enrollmentId}::uuid AND status = 'active' AND next_run_at <= ${this.clock.now()}
             FOR UPDATE SKIP LOCKED`;
          if (locked.length === 0) return;
          const e = await tx.sequenceEnrollment.findUniqueOrThrow({ where: { id: enrollmentId } });
          const seq = await tx.sequence.findUniqueOrThrow({
            where: { id: e.sequenceId },
            include: { steps: { orderBy: { stepIndex: 'asc' } } },
          });
          const now = this.clock.now();
          const close = (status: 'completed' | 'exited', reason: string | null) =>
            tx.sequenceEnrollment.update({
              where: { id: e.id },
              data: { status, exitReason: reason, nextRunAt: null, finishedAt: now },
            });
          if (seq.status !== 'active' || seq.deletedAt) {
            await tx.sequenceEnrollment.update({ where: { id: e.id }, data: { status: 'paused' } });
            return;
          }
          const ref = recordOf(e);
          const record = await this.records.load(tx, RECORD_ENTITY[ref.entity], ref.id);
          if (!record) return void (await close('exited', 'record_gone'));
          const step = seq.steps[e.currentStep];
          if (!step) return void (await close('completed', null));
          const { timezone } = await tx.orgSettings.findFirstOrThrow({
            select: { timezone: true },
          });
          const env: StepEnv = {
            ruleId: null,
            ownerId: seq.ownerId,
            record,
            key: `${e.id}:${e.currentStep}`,
            timezone,
            now,
          };
          const config = SequenceStepSchema.parse({
            ...(step.config as Record<string, unknown>),
            actionType: step.actionType,
            waitDays: step.waitDays,
            businessDays: step.businessDays,
          });
          await this.execute(tx, env, config);
          const next = seq.steps[e.currentStep + 1];
          if (!next) return void (await close('completed', null));
          await tx.sequenceEnrollment.update({
            where: { id: e.id },
            data: {
              currentStep: e.currentStep + 1,
              lastError: null,
              nextRunAt: nextSendAt(
                now,
                next.waitDays,
                next.businessDays,
                seq.sendWindow as unknown as SendWindow,
                timezone,
              ),
            },
          });
        }, opts),
      );
    } catch (err) {
      const message = errorText(err);
      this.logger.warn(`Secuencia ${sequenceId}, inscripción ${enrollmentId}: ${message}`);
      await requestContext.run({ ...ctx, actorType: 'system' }, () =>
        this.tenantDb.run(
          (tx) =>
            tx.sequenceEnrollment.updateMany({
              where: { id: enrollmentId, status: 'active' },
              data: {
                status: 'exited',
                exitReason: 'error',
                lastError: message,
                nextRunAt: null,
                finishedAt: this.clock.now(),
              },
            }),
          opts,
        ),
      );
    }
  }

  private async execute(tx: Tx, env: StepEnv, step: SequenceStepInput): Promise<void> {
    switch (step.actionType) {
      case 'create_task': {
        const ctx = await this.access.automation(tx, env.ownerId);
        await this.actions.createTask(tx, ctx, env, {
          subject: step.subject,
          dueInDays: 0,
          priority: step.priority,
          ownerId: env.record.ownerId,
        });
        return;
      }
      case 'send_email': {
        const outcome = await this.actions.sendEmail(tx, env, step.templateId);
        if (outcome.status === 'skipped') throw new Error(String(outcome.result.reason));
        return;
      }
      case 'notify':
        await this.actions.notify(tx, env, [env.record.ownerId], step.message);
        return;
    }
  }

  /** Salidas automáticas: respuesta recibida, cambio de etapa o conversión del lead. */
  private async onExitEvent(
    tx: Tx,
    type: string,
    entityId: string,
    payload: Prisma.JsonValue,
  ): Promise<void> {
    const p = (payload ?? {}) as Record<string, unknown>;
    const exit = async (reason: SequenceExit, where: Prisma.SequenceEnrollmentWhereInput) => {
      await tx.sequenceEnrollment.updateMany({
        where: {
          ...where,
          status: { in: ['active', 'paused'] },
          sequence: { exitConditions: { array_contains: [reason] } },
        },
        data: {
          status: 'exited',
          exitReason: reason,
          nextRunAt: null,
          finishedAt: this.clock.now(),
        },
      });
    };
    if (type === DomainEventType.emailReceived && typeof p.threadId === 'string') {
      const links = await tx.emailThreadLink.findMany({ where: { threadId: p.threadId } });
      const or: Prisma.SequenceEnrollmentWhereInput[] = links.flatMap((l) => [
        ...(l.leadId ? [{ leadId: l.leadId }] : []),
        ...(l.partyId ? [{ partyId: l.partyId }] : []),
        ...(l.opportunityId ? [{ opportunityId: l.opportunityId }] : []),
      ]);
      if (or.length > 0) await exit('replied', { OR: or });
    }
    if (type === DomainEventType.opportunityStageChanged)
      await exit('stage_changed', { opportunityId: entityId });
    if (type === DomainEventType.leadConverted) await exit('converted', { leadId: entityId });
  }

  // ── Internas ─────────────────────────────────────────────────
  private async validate(tx: Tx, ctx: AccessContext, input: SaveSequence): Promise<void> {
    for (const [i, s] of input.steps.entries()) {
      if (s.actionType === 'send_email') {
        this.access.assert(ctx, 'communication.send');
        if (!(await tx.emailTemplate.count({ where: { id: s.templateId } }))) {
          throw invalid(`steps.${i}.templateId`, 'not_found');
        }
      }
      if (s.actionType === 'create_task') this.access.assert(ctx, 'activities.create');
    }
    if (input.exitConditions.includes('stage_changed') && input.entityType !== 'opportunity') {
      throw invalid('exitConditions', 'unsupported');
    }
    if (input.exitConditions.includes('converted') && input.entityType !== 'lead') {
      throw invalid('exitConditions', 'unsupported');
    }
  }

  private async assertRecord(
    tx: Tx,
    ctx: AccessContext,
    entity: SequenceEntity,
    recordId: string,
  ): Promise<void> {
    const record = await this.records.load(tx, RECORD_ENTITY[entity], recordId);
    if (!record || (entity === 'person' && !record.personId))
      throw new AppError(ErrorCode.notFound);
    this.access.assert(ctx, EDIT_PERMISSION[entity], {
      ownerId: record.ownerId,
      teamId: record.teamId,
    });
  }

  private async lock(tx: Tx, id: string, version?: number): Promise<Sequence> {
    await tx.$queryRaw`SELECT id FROM sequence WHERE id = ${id}::uuid FOR UPDATE`;
    const seq = await tx.sequence.findFirst({ where: { id, deletedAt: null } });
    if (!seq) throw new AppError(ErrorCode.notFound);
    if (version !== undefined && seq.version !== version)
      throw new AppError(ErrorCode.versionConflict);
    return seq;
  }

  private record(tx: Tx, action: string, id: string, context?: Record<string, unknown>) {
    return this.audit.record(tx, {
      category: 'automation',
      action,
      entityType: 'sequence',
      entityId: id,
      ...(context ? { context: context as Prisma.InputJsonObject } : {}),
    });
  }

  private steps(seq: SequenceWithSteps): SequenceStepInput[] {
    return seq.steps.map((s) =>
      SequenceStepSchema.parse({
        ...(s.config as Record<string, unknown>),
        actionType: s.actionType,
        waitDays: s.waitDays,
        businessDays: s.businessDays,
      }),
    );
  }

  private async rows(tx: Tx, seqs: SequenceWithSteps[]): Promise<SequenceRow[]> {
    if (seqs.length === 0) return [];
    const stats = await tx.sequenceEnrollment.groupBy({
      by: ['sequenceId', 'status', 'exitReason'],
      where: { sequenceId: { in: seqs.map((s) => s.id) } },
      _count: { _all: true },
    });
    const count = (id: string, pick: (s: (typeof stats)[number]) => boolean) =>
      stats.filter((s) => s.sequenceId === id && pick(s)).reduce((n, s) => n + s._count._all, 0);
    const owners = await this.lookups.memberRefs(
      tx,
      seqs.map((s) => s.ownerId),
    );
    return seqs.map((s) => ({
      id: s.id,
      name: s.name,
      entityType: s.entityType,
      status: s.status,
      stepCount: s.steps.length,
      active: count(s.id, (x) => x.status === 'active' || x.status === 'paused'),
      completed: count(s.id, (x) => x.status === 'completed'),
      exited: count(s.id, (x) => x.status === 'exited'),
      exitedByReply: count(s.id, (x) => x.status === 'exited' && x.exitReason === 'replied'),
      exitedByConversion: count(s.id, (x) => x.status === 'exited' && x.exitReason === 'converted'),
      owner: owners.get(s.ownerId) ?? {
        id: s.ownerId,
        name: '—',
        avatarUrl: null,
        isActive: false,
      },
      updatedAt: s.updatedAt.toISOString(),
    }));
  }

  private async detail(tx: Tx, ctx: AccessContext, id: string): Promise<SequenceDto> {
    const seq = await tx.sequence.findFirst({
      where: { id, deletedAt: null },
      include: { steps: { orderBy: { stepIndex: 'asc' } } },
    });
    if (!seq) throw new AppError(ErrorCode.notFound);
    const [row] = await this.rows(tx, [seq]);
    return {
      ...(row as SequenceRow),
      steps: this.steps(seq),
      exitConditions: seq.exitConditions as unknown as SequenceExit[],
      sendWindow: seq.sendWindow as unknown as SendWindow,
      version: seq.version,
      can: { edit: this.access.has(ctx, 'automations.manage') },
    };
  }

  private async enrollmentDtos(
    tx: Tx,
    ctx: AccessContext,
    rows: SequenceEnrollment[],
  ): Promise<EnrollmentDto[]> {
    if (rows.length === 0) return [];
    const seqs = await tx.sequence.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.sequenceId))] } },
      include: { _count: { select: { steps: true } } },
    });
    const refs = new Map<string, { id: string; name: string; restricted: boolean }>();
    for (const entity of ['lead', 'person', 'opportunity'] as SequenceEntity[]) {
      const ids = rows
        .map(recordOf)
        .filter((r) => r.entity === entity)
        .map((r) => r.id);
      for (const [k, v] of await this.records.refs(tx, ctx, RECORD_ENTITY[entity], ids))
        refs.set(k, v);
    }
    const members = await this.lookups.memberRefs(
      tx,
      rows.map((r) => r.enrolledBy),
    );
    return rows.map((r) => {
      const rec = recordOf(r);
      const seq = seqs.find((s) => s.id === r.sequenceId);
      const ref = refs.get(rec.id) ?? { id: rec.id, name: '', restricted: true };
      const canEdit = !ref.restricted;
      return {
        id: r.id,
        sequence: { id: r.sequenceId, name: seq?.name ?? '', stepCount: seq?._count.steps ?? 0 },
        record: { ...ref, kind: rec.entity },
        status: r.status,
        currentStep: r.currentStep,
        nextRunAt: r.nextRunAt?.toISOString() ?? null,
        exitReason: r.exitReason,
        lastError: r.lastError,
        enrolledBy: r.enrolledBy ? (members.get(r.enrolledBy) ?? null) : null,
        enrolledAt: r.enrolledAt.toISOString(),
        finishedAt: r.finishedAt?.toISOString() ?? null,
        can: { exit: canEdit && (r.status === 'active' || r.status === 'paused') },
      };
    });
  }
}
