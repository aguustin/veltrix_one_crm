import { Inject, Injectable } from '@nestjs/common';
import {
  DomainEventType,
  ErrorCode,
  type ArchivePipeline,
  type CreatePipeline,
  type CreateStage,
  type DeleteStage,
  type PipelineDto,
  type PipelineStageDto,
  type UpdatePipeline,
  type UpdateStage,
} from '@crm/contracts';
import type { Pipeline, PipelineStage, Prisma } from '@crm/db';
import { localDate, newId, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { Outbox } from '../../core/outbox/outbox';
import { AccessService } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { invalid } from '../customers/party-writer';
import { rateTable } from './money';
import { DEFAULT_STAGES, loadPipelines, toPipelineDto, toStageDto } from './pipeline-defaults';
import { StageMover } from './stage-mover';

const MOVE_TIMEOUT_MS = 120_000;

export interface PipelineUsage {
  pipelines: Record<string, number>;
  stages: Record<string, number>;
}

/**
 * Pipelines y etapas (docs/ux-ui.md §7.5). Cada pipeline tiene al menos una etapa abierta y
 * exactamente una ganada y una perdida, al final y fijas.
 */
@Injectable()
export class PipelinesService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly mover: StageMover,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Pipelines con la cantidad de oportunidades abiertas de cada uno y de cada etapa. */
  list(): Promise<{ items: PipelineDto[]; open: PipelineUsage }> {
    return this.tenantDb.run(async (tx) => {
      const counts = await tx.opportunity.groupBy({
        by: ['pipelineId', 'stageId'],
        where: { status: 'open', deletedAt: null },
        _count: { _all: true },
      });
      const open: PipelineUsage = { pipelines: {}, stages: {} };
      for (const c of counts) {
        open.pipelines[c.pipelineId] = (open.pipelines[c.pipelineId] ?? 0) + c._count._all;
        open.stages[c.stageId] = c._count._all;
      }
      return { items: await loadPipelines(tx), open };
    });
  }

  create(input: CreatePipeline): Promise<PipelineDto> {
    return this.tenantDb.run(async (tx) => {
      await this.assertTeams(tx, input.teamIds);
      const source = input.copyFromId
        ? await tx.pipelineStage.findMany({
            where: { pipelineId: input.copyFromId, archivedAt: null },
            orderBy: { sort: 'asc' },
          })
        : null;
      if (input.copyFromId && source?.length === 0) throw invalid('copyFromId', 'not_found');
      const organizationId = currentOrganizationId();
      const last = await tx.pipeline.findFirst({ orderBy: { sort: 'desc' } });
      const id = newId();
      await tx.pipeline.create({
        data: { id, organizationId, name: input.name, sort: (last?.sort ?? 0) + 1 },
      });
      if (input.teamIds.length > 0) {
        await tx.pipelineTeam.createMany({
          data: input.teamIds.map((teamId) => ({ organizationId, pipelineId: id, teamId })),
        });
      }
      const stages = (source ?? DEFAULT_STAGES).map((s, i) => ({
        id: newId(),
        organizationId,
        pipelineId: id,
        name: s.name as Prisma.InputJsonObject,
        category: s.category,
        probability: s.probability,
        stallAfterDays: s.stallAfterDays,
        isCommit: s.isCommit,
        color: s.color,
        sort: i + 1,
      }));
      await tx.pipelineStage.createMany({ data: stages });
      await this.changed(tx, 'pipeline.created', id, {
        name: input.name,
        ...(input.copyFromId ? { copyFromId: input.copyFromId } : {}),
      });
      return this.dto(tx, id);
    });
  }

  update(id: string, input: UpdatePipeline): Promise<PipelineDto> {
    return this.tenantDb.run(async (tx) => {
      const pipeline = await this.lockPipeline(tx, id, input.version);
      const changes: Record<string, unknown> = {};
      if (input.name) changes.name = { from: pipeline.name, to: input.name };
      if (input.isDefault && !pipeline.isDefault) {
        if (pipeline.archivedAt) throw invalid('isDefault', 'archived');
        await tx.pipeline.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
        changes.isDefault = { from: false, to: true };
      }
      if (input.teamIds) {
        await this.assertTeams(tx, input.teamIds);
        const before = await tx.pipelineTeam.findMany({ where: { pipelineId: id } });
        await tx.pipelineTeam.deleteMany({ where: { pipelineId: id } });
        await tx.pipelineTeam.createMany({
          data: [...new Set(input.teamIds)].map((teamId) => ({
            organizationId: currentOrganizationId(),
            pipelineId: id,
            teamId,
          })),
        });
        changes.teamIds = { from: before.map((t) => t.teamId), to: input.teamIds };
      }
      await tx.pipeline.update({
        where: { id },
        data: {
          ...(input.name ? { name: input.name } : {}),
          ...(input.isDefault ? { isDefault: true } : {}),
          version: { increment: 1 },
        },
      });
      await this.changed(tx, 'pipeline.updated', id, changes as Prisma.InputJsonObject);
      return this.dto(tx, id);
    });
  }

  /**
   * Sin oportunidades abiertas, o moviéndolas a otro pipeline con el mapeo de etapas. Las cerradas
   * se quedan: su historia no cambia.
   */
  archive(id: string, input: ArchivePipeline): Promise<PipelineDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(
      async (tx) => {
        const pipeline = await this.lockPipeline(tx, id, input.version);
        if (pipeline.archivedAt) return this.dto(tx, id);
        if (pipeline.isDefault) throw invalid('id', 'default_pipeline');
        const open = await tx.opportunity.findMany({
          where: { pipelineId: id, status: 'open', deletedAt: null },
          orderBy: { id: 'asc' },
        });
        if (open.length > 0) {
          if (!input.moveTo) throw invalid('moveTo', 'has_open_opportunities');
          const { pipelineId, stages } = input.moveTo;
          if (pipelineId === id) throw invalid('moveTo.pipelineId', 'invalid');
          const target = await tx.pipeline.findFirst({
            where: { id: pipelineId, archivedAt: null },
          });
          if (!target) throw invalid('moveTo.pipelineId', 'not_found');
          const rates = await this.todayRates(tx);
          for (const o of open) {
            const to = await this.openStage(tx, pipelineId, stages[o.stageId], 'moveTo.stages');
            await tx.$queryRaw`SELECT id FROM opportunity WHERE id = ${o.id}::uuid FOR UPDATE`;
            await this.mover.move(tx, ctx.memberId, o, to, rates, {}, false);
          }
        }
        await tx.pipeline.update({
          where: { id },
          data: { archivedAt: this.clock.now(), version: { increment: 1 } },
        });
        await this.changed(tx, 'pipeline.archived', id, { moved: open.length });
        return this.dto(tx, id);
      },
      { timeoutMs: MOVE_TIMEOUT_MS },
    );
  }

  unarchive(id: string): Promise<PipelineDto> {
    return this.tenantDb.run(async (tx) => {
      const pipeline = await this.lockPipeline(tx, id);
      if (!pipeline.archivedAt) return this.dto(tx, id);
      await tx.pipeline.update({
        where: { id },
        data: { archivedAt: null, version: { increment: 1 } },
      });
      await this.changed(tx, 'pipeline.restored', id, {});
      return this.dto(tx, id);
    });
  }

  reorder(ids: string[]): Promise<{ items: PipelineDto[] }> {
    return this.tenantDb.run(async (tx) => {
      const all = await tx.pipeline.findMany({ select: { id: true } });
      if (all.length !== ids.length || !all.every((p) => ids.includes(p.id))) {
        throw invalid('ids', 'incomplete');
      }
      for (const [i, pid] of ids.entries()) {
        await tx.pipeline.update({ where: { id: pid }, data: { sort: i + 1 } });
      }
      await this.changed(tx, 'pipeline.reordered', null, { ids });
      return { items: await loadPipelines(tx) };
    });
  }

  // ── Etapas ───────────────────────────────────────────────────
  /** Las nuevas son abiertas y van después de la última abierta. */
  createStage(pipelineId: string, input: CreateStage): Promise<PipelineStageDto> {
    return this.tenantDb.run(async (tx) => {
      await this.lockPipeline(tx, pipelineId);
      const lastOpen = await tx.pipelineStage.findFirst({
        where: { pipelineId, category: 'open' },
        orderBy: { sort: 'desc' },
      });
      const sort = (lastOpen?.sort ?? 0) + 1;
      await tx.pipelineStage.updateMany({
        where: { pipelineId, sort: { gte: sort } },
        data: { sort: { increment: 1 } },
      });
      const stage = await tx.pipelineStage.create({
        data: {
          id: newId(),
          organizationId: currentOrganizationId(),
          pipelineId,
          name: input.name,
          category: 'open',
          probability: input.probability,
          stallAfterDays: input.stallAfterDays,
          isCommit: input.isCommit,
          color: input.color,
          sort,
        },
      });
      await this.changed(tx, 'pipeline_stage.created', stage.id, { pipelineId, name: input.name });
      return toStageDto(stage);
    });
  }

  updateStage(id: string, input: UpdateStage): Promise<PipelineStageDto> {
    return this.tenantDb.run(async (tx) => {
      const stage = await this.lockStage(tx, id);
      if (stage.version !== input.version) throw new AppError(ErrorCode.versionConflict);
      const closing = stage.category !== 'open';
      // Ganada y perdida tienen probabilidad fija, no se estancan ni cuentan como compromiso.
      if (closing && input.probability !== undefined) throw invalid('probability', 'fixed');
      if (closing && input.stallAfterDays) throw invalid('stallAfterDays', 'closing_stage');
      if (closing && input.isCommit) throw invalid('isCommit', 'closing_stage');
      const data = {
        ...(input.name ? { name: input.name } : {}),
        ...(input.probability !== undefined ? { probability: input.probability } : {}),
        ...(input.stallAfterDays !== undefined ? { stallAfterDays: input.stallAfterDays } : {}),
        ...(input.isCommit !== undefined ? { isCommit: input.isCommit } : {}),
        ...(input.color !== undefined ? { color: input.color } : {}),
      };
      const updated = await tx.pipelineStage.update({
        where: { id },
        data: { ...data, version: { increment: 1 } },
      });
      // Un umbral nuevo se aplica en la próxima revisión de estancadas.
      const changes = Object.fromEntries(
        Object.entries(data).map(([k, v]) => [
          k,
          { from: (stage as Record<string, unknown>)[k], to: v },
        ]),
      );
      await this.changed(tx, 'pipeline_stage.updated', id, changes as Prisma.InputJsonObject);
      return toStageDto(updated);
    });
  }

  /** Sólo las abiertas se reordenan: ganada y perdida quedan al final. */
  reorderStages(pipelineId: string, ids: string[]): Promise<PipelineDto> {
    return this.tenantDb.run(async (tx) => {
      await this.lockPipeline(tx, pipelineId);
      const open = await tx.pipelineStage.findMany({
        where: { pipelineId, category: 'open', archivedAt: null },
        select: { id: true },
      });
      if (open.length !== ids.length || !open.every((s) => ids.includes(s.id))) {
        throw invalid('ids', 'incomplete');
      }
      const closing = await tx.pipelineStage.findMany({
        where: { pipelineId, OR: [{ category: { not: 'open' } }, { archivedAt: { not: null } }] },
        orderBy: { sort: 'asc' },
      });
      const order = [...ids, ...closing.map((s) => s.id)];
      // Primero fuera de rango, para no chocar con el orden actual.
      await tx.pipelineStage.updateMany({
        where: { pipelineId },
        data: { sort: { increment: 10_000 } },
      });
      for (const [i, sid] of order.entries()) {
        await tx.pipelineStage.update({ where: { id: sid }, data: { sort: i + 1 } });
      }
      await this.changed(tx, 'pipeline_stage.reordered', pipelineId, { ids });
      return this.dto(tx, pipelineId);
    });
  }

  /**
   * Una etapa abierta con oportunidades se elimina moviéndolas a otra. Si tiene historia se archiva
   * (los tiempos por etapa siguen calculándose); si no, se borra.
   */
  deleteStage(id: string, input: DeleteStage): Promise<PipelineDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(
      async (tx) => {
        const stage = await this.lockStage(tx, id);
        if (stage.category !== 'open') throw invalid('id', 'closing_stage');
        await this.lockPipeline(tx, stage.pipelineId);
        const others = await tx.pipelineStage.count({
          where: {
            pipelineId: stage.pipelineId,
            category: 'open',
            archivedAt: null,
            id: { not: id },
          },
        });
        if (others === 0) throw invalid('id', 'last_open_stage');
        const open = await tx.opportunity.findMany({
          where: { stageId: id, status: 'open' },
          orderBy: { id: 'asc' },
        });
        if (open.length > 0) {
          if (!input.moveToStageId) throw invalid('moveToStageId', 'has_open_opportunities');
          if (input.moveToStageId === id) throw invalid('moveToStageId', 'invalid');
          const to = await this.openStage(
            tx,
            stage.pipelineId,
            input.moveToStageId,
            'moveToStageId',
          );
          const rates = await this.todayRates(tx);
          for (const o of open) {
            await tx.$queryRaw`SELECT id FROM opportunity WHERE id = ${o.id}::uuid FOR UPDATE`;
            await this.mover.move(tx, ctx.memberId, o, to, rates, {}, false);
          }
        }
        const referenced =
          (await tx.opportunityStageHistory.count({
            where: { OR: [{ fromStageId: id }, { toStageId: id }] },
          })) + (await tx.opportunity.count({ where: { stageId: id } }));
        if (referenced > 0) {
          await tx.pipelineStage.update({
            where: { id },
            data: { archivedAt: this.clock.now(), isCommit: false, version: { increment: 1 } },
          });
        } else {
          await tx.pipelineStage.delete({ where: { id } });
        }
        await this.changed(tx, 'pipeline_stage.deleted', id, {
          pipelineId: stage.pipelineId,
          name: stage.name as Prisma.InputJsonObject,
          moved: open.length,
        });
        return this.dto(tx, stage.pipelineId);
      },
      { timeoutMs: MOVE_TIMEOUT_MS },
    );
  }

  // ── Para el módulo de oportunidades ──────────────────────────
  /** Una etapa abierta y vigente del pipeline indicado. */
  async openStage(
    tx: Tx,
    pipelineId: string,
    stageId: string | undefined,
    path = 'stageId',
  ): Promise<PipelineStage> {
    const stage = stageId
      ? await tx.pipelineStage.findFirst({ where: { id: stageId, pipelineId, archivedAt: null } })
      : null;
    if (!stage) throw invalid(path, 'not_found');
    if (stage.category !== 'open') throw invalid(path, 'stage_needs_action');
    return stage;
  }

  async firstOpenStage(tx: Tx, pipelineId: string): Promise<PipelineStage> {
    return tx.pipelineStage.findFirstOrThrow({
      where: { pipelineId, category: 'open', archivedAt: null },
      orderBy: { sort: 'asc' },
    });
  }

  async closingStage(tx: Tx, pipelineId: string, category: 'won' | 'lost'): Promise<PipelineStage> {
    const stage = await tx.pipelineStage.findFirst({
      where: { pipelineId, category, archivedAt: null },
    });
    if (!stage) throw new AppError(ErrorCode.conflict);
    return stage;
  }

  /**
   * Un pipeline vigente que la oportunidad puede usar: sin equipos asignados, o con el equipo de la
   * oportunidad o alguno de su responsable.
   */
  async usable(
    tx: Tx,
    pipelineId: string | undefined,
    who: { ownerId: string; teamId: string | null },
    path = 'pipelineId',
  ): Promise<Pipeline> {
    const ownerTeams = (
      await tx.teamMembership.findMany({
        where: { memberId: who.ownerId },
        select: { teamId: true },
      })
    ).map((t) => t.teamId);
    const teams = [...new Set([...ownerTeams, ...(who.teamId ? [who.teamId] : [])])];
    const available: Prisma.PipelineWhereInput = {
      archivedAt: null,
      OR: [{ teams: { none: {} } }, { teams: { some: { teamId: { in: teams } } } }],
    };
    if (pipelineId) {
      const found = await tx.pipeline.findFirst({ where: { id: pipelineId, ...available } });
      if (!found) throw invalid(path, 'not_available');
      return found;
    }
    const found =
      (await tx.pipeline.findFirst({ where: { isDefault: true, ...available } })) ??
      (await tx.pipeline.findFirst({ where: available, orderBy: { sort: 'asc' } }));
    if (!found) throw invalid(path, 'not_available');
    return found;
  }

  async todayRates(tx: Tx) {
    const { timezone } = await tx.orgSettings.findFirstOrThrow({ select: { timezone: true } });
    return rateTable(tx, localDate(this.clock.now(), timezone));
  }

  // ── Internos ─────────────────────────────────────────────────
  private async lockPipeline(tx: Tx, id: string, version?: number): Promise<Pipeline> {
    await tx.$queryRaw`SELECT id FROM pipeline WHERE id = ${id}::uuid FOR UPDATE`;
    const pipeline = await tx.pipeline.findFirst({ where: { id } });
    if (!pipeline) throw new AppError(ErrorCode.notFound);
    if (version !== undefined && pipeline.version !== version) {
      throw new AppError(ErrorCode.versionConflict);
    }
    return pipeline;
  }

  private async lockStage(tx: Tx, id: string): Promise<PipelineStage> {
    await tx.$queryRaw`SELECT id FROM pipeline_stage WHERE id = ${id}::uuid FOR UPDATE`;
    const stage = await tx.pipelineStage.findFirst({ where: { id, archivedAt: null } });
    if (!stage) throw new AppError(ErrorCode.notFound);
    return stage;
  }

  private async assertTeams(tx: Tx, teamIds: string[]): Promise<void> {
    if (teamIds.length === 0) return;
    const found = await tx.team.count({ where: { id: { in: teamIds } } });
    if (found !== new Set(teamIds).size) throw invalid('teamIds', 'not_found');
  }

  private async dto(tx: Tx, id: string): Promise<PipelineDto> {
    const p = await tx.pipeline.findFirstOrThrow({
      where: { id },
      include: { stages: true, teams: { select: { teamId: true } } },
    });
    return toPipelineDto(p);
  }

  private async changed(
    tx: Tx,
    action: string,
    entityId: string | null,
    changes: Prisma.InputJsonObject,
  ): Promise<void> {
    await this.audit.record(tx, {
      category: 'administration',
      action,
      entityType: action.split('.')[0] as string,
      entityId: entityId ?? currentOrganizationId(),
      changes,
    });
    // Los listados y formularios abiertos refrescan sus datos de referencia.
    await this.outbox.record(tx, {
      eventType: DomainEventType.settingsUpdated,
      entityType: 'pipeline',
      entityId: entityId ?? currentOrganizationId(),
      payload: {},
    });
  }
}
