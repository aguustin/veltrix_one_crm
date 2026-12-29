import { Injectable } from '@nestjs/common';
import {
  ErrorCode,
  type AutomationEntity,
  type AutomationRunDto,
  type AutomationRunPage,
  type AutomationRunRow,
} from '@crm/contracts';
import { Prisma, type AutomationRun } from '@crm/db';
import { keyset } from '../../core/db/keyset';
import { currentOrganizationId, onCommit, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { QueueService } from '../../core/queue/queue.service';
import { QueueName } from '../../core/queue/queues';
import { AccessService, type AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { AutomationRecords } from './automation-records';

/** Qué disparó la ejecución, sin el identificador: evento, fecha, programación o existentes. */
const triggerKind = (key: string) => key.split(':')[0] ?? key;

/** Historial de ejecuciones y errores (F11), con reintento de los pasos fallidos. */
@Injectable()
export class RunsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly records: AutomationRecords,
    private readonly queues: QueueService,
  ) {}

  list(query: {
    ruleId?: string | undefined;
    status?: AutomationRun['status'] | undefined;
    entityId?: string | undefined;
    cursor?: string | undefined;
    limit: number;
  }): Promise<AutomationRunPage> {
    const ctx = this.access.current();
    this.access.assert(ctx, 'automations.view');
    return this.tenantDb.run(async (tx) => {
      const page = keyset(
        [{ field: 'createdAt', dir: 'desc', date: true }],
        query.cursor,
        query.limit,
      );
      const where: Prisma.AutomationRunWhereInput = {
        ...(query.ruleId ? { ruleId: query.ruleId } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(query.entityId ? { entityId: query.entityId } : {}),
      };
      const rows = await tx.automationRun.findMany({
        where: page.where ? { AND: [where, page.where] } : where,
        orderBy: page.orderBy as Prisma.AutomationRunOrderByWithRelationInput[],
        take: page.take,
      });
      const result = page.page(rows);
      return { ...result, items: await this.rows(tx, ctx, result.items) };
    });
  }

  get(id: string): Promise<AutomationRunDto> {
    const ctx = this.access.current();
    this.access.assert(ctx, 'automations.view');
    return this.tenantDb.run((tx) => this.detail(tx, ctx, id));
  }

  /** Vuelve a intentar los pasos fallidos (idempotente: sólo los que siguen fallidos). */
  retry(id: string): Promise<AutomationRunDto> {
    const ctx = this.access.current();
    this.access.assert(ctx, 'automations.manage');
    return this.tenantDb.run(async (tx) => {
      await tx.$queryRaw`SELECT id FROM automation_run WHERE id = ${id}::uuid FOR UPDATE`;
      const run = await tx.automationRun.findUnique({ where: { id } });
      if (!run) throw new AppError(ErrorCode.notFound);
      if (run.status !== 'failed')
        throw new AppError(ErrorCode.conflict, undefined, [{ path: 'status', code: run.status }]);
      const rule = await tx.automationRule.findUnique({ where: { id: run.ruleId } });
      if (!rule || rule.deletedAt || rule.status !== 'active') {
        throw new AppError(ErrorCode.conflict, undefined, [
          { path: 'rule', code: 'rule_inactive' },
        ]);
      }
      const { count } = await tx.automationRunStep.updateMany({
        where: { runId: id, status: 'failed' },
        data: { status: 'pending', dueAt: new Date(), error: null, finishedAt: null },
      });
      if (count === 0)
        throw new AppError(ErrorCode.conflict, undefined, [{ path: 'steps', code: 'none_failed' }]);
      await tx.automationRun.update({
        where: { id },
        data: { status: 'running', error: Prisma.DbNull, finishedAt: null },
      });
      await this.audit.record(tx, {
        category: 'automation',
        action: 'automation_run.retried',
        entityType: 'automation_run',
        entityId: id,
        context: { ruleId: run.ruleId, steps: count },
      });
      const organizationId = currentOrganizationId();
      onCommit(() => {
        void this.queues
          .get(QueueName.automations)
          .add(
            'automation.run',
            { organizationId, runId: id },
            { jobId: `retry-${id}-${Date.now()}` },
          );
      });
      return this.detail(tx, ctx, id);
    });
  }

  private async rows(
    tx: Tx,
    ctx: AccessContext,
    runs: AutomationRun[],
  ): Promise<AutomationRunRow[]> {
    if (runs.length === 0) return [];
    const rules = await tx.automationRule.findMany({
      where: { id: { in: [...new Set(runs.map((r) => r.ruleId))] } },
      select: { id: true, name: true },
    });
    const versions = await tx.automationRuleVersion.findMany({
      where: { id: { in: [...new Set(runs.map((r) => r.ruleVersionId))] } },
      select: { id: true, version: true },
    });
    const refs = new Map<string, { id: string; name: string; restricted: boolean }>();
    for (const entity of ['lead', 'party', 'opportunity', 'service'] as AutomationEntity[]) {
      const ids = runs.filter((r) => r.entityType === entity).map((r) => r.entityId);
      if (ids.length === 0) continue;
      for (const [k, v] of await this.records.refs(tx, ctx, entity, ids))
        refs.set(`${entity}:${k}`, v);
    }
    return runs.map((r) => ({
      id: r.id,
      rule: { id: r.ruleId, name: rules.find((x) => x.id === r.ruleId)?.name ?? '' },
      versionNumber: versions.find((v) => v.id === r.ruleVersionId)?.version ?? 0,
      entityType: r.entityType,
      record: refs.get(`${r.entityType}:${r.entityId}`) ?? {
        id: r.entityId,
        name: '',
        restricted: true,
      },
      status: r.status,
      skipReason: r.skipReason,
      depth: r.depth,
      triggerKind: triggerKind(r.triggerKey),
      createdAt: r.createdAt.toISOString(),
      finishedAt: r.finishedAt?.toISOString() ?? null,
    }));
  }

  private async detail(tx: Tx, ctx: AccessContext, id: string): Promise<AutomationRunDto> {
    const run = await tx.automationRun.findUnique({
      where: { id },
      include: { steps: { orderBy: { stepIndex: 'asc' } } },
    });
    if (!run) throw new AppError(ErrorCode.notFound);
    const [row] = await this.rows(tx, ctx, [run]);
    const error = run.error as { message?: string; code?: string } | null;
    return {
      ...(row as AutomationRunRow),
      error: error ? (error.message ?? error.code ?? null) : null,
      steps: run.steps.map((s) => ({
        index: s.stepIndex,
        actionType: s.actionType,
        status: s.status,
        dueAt: s.dueAt.toISOString(),
        attempts: s.attempts,
        result: (s.result as Record<string, unknown> | null) ?? null,
        error: s.error,
        finishedAt: s.finishedAt?.toISOString() ?? null,
      })),
      can: { retry: run.status === 'failed' && this.access.has(ctx, 'automations.manage') },
    };
  }
}
