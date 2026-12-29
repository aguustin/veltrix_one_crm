import { Inject, Injectable } from '@nestjs/common';
import {
  ACTIONS_BY_ENTITY,
  AUTOMATION_CHANGE_FIELDS,
  AUTOMATION_DATE_FIELDS,
  AUTOMATION_LIMITS,
  AUTOMATION_SET_FIELDS,
  AutomationOptionsSchema,
  ErrorCode,
  TRIGGERS_BY_ENTITY,
  type AutomationAction,
  type AutomationEntity,
  type AutomationRuleDto,
  type AutomationRuleRow,
  type AutomationTrigger,
  type FilterItem,
  type RuleImpact,
  type SaveAutomationRule,
  type TestRuleResult,
} from '@crm/contracts';
import type { AutomationRule, AutomationRuleVersion, Prisma } from '@crm/db';
import { newId, normalizeText, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { AccessService, type AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { LookupsService } from '../customization/lookups.service';
import { sequenceEntityOf } from './automation-actions';
import { AutomationEngine } from './automation-engine';
import { actionPermissions, recordPermissions } from './automation-permissions';
import { AutomationRecords, type RecordInfo } from './automation-records';
import { PoolsService } from './pools.service';

const invalid = (path: string, code: string) =>
  new AppError(ErrorCode.validationFailed, undefined, [{ path, code }]);

type RuleContent = Pick<
  SaveAutomationRule,
  'entityType' | 'trigger' | 'conditions' | 'actions' | 'options'
>;

/** Campo que una acción modifica, para detectar ciclos directos con el disparador. */
function writes(a: AutomationAction): string | null {
  if (a.type === 'set_field')
    return a.field.startsWith('cf:') ? `customFields.${a.field.slice(3)}` : a.field;
  if (a.type === 'add_tag' || a.type === 'remove_tag') return 'tagIds';
  if (a.type === 'assign_owner') return 'ownerId';
  return null;
}

/**
 * Reglas de automatización (F11): edición con versiones, validación al guardar (permisos del
 * creador, referencias, campos sensibles, ciclos directos), activación con aviso de alcance y prueba
 * contra un registro sin ejecutar nada.
 */
@Injectable()
export class RulesService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly lookups: LookupsService,
    private readonly records: AutomationRecords,
    private readonly pools: PoolsService,
    private readonly engine: AutomationEngine,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  // ── Lectura ──────────────────────────────────────────────────
  list(query: {
    status?: string | undefined;
    entityType?: string | undefined;
    q?: string | undefined;
  }): Promise<{
    items: AutomationRuleRow[];
  }> {
    const ctx = this.access.current();
    this.access.assert(ctx, 'automations.view');
    return this.tenantDb.run(async (tx) => {
      const rules = await tx.automationRule.findMany({
        where: {
          deletedAt: null,
          ...(query.status ? { status: query.status as AutomationRule['status'] } : {}),
          ...(query.entityType ? { entityType: query.entityType as AutomationEntity } : {}),
          ...(query.q ? { nameKey: { contains: normalizeText(query.q) } } : {}),
        },
        orderBy: [{ nameKey: 'asc' }, { id: 'asc' }],
        take: 500,
      });
      return { items: await this.rows(tx, rules) };
    });
  }

  get(id: string): Promise<AutomationRuleDto> {
    const ctx = this.access.current();
    this.access.assert(ctx, 'automations.view');
    return this.tenantDb.run((tx) => this.detail(tx, ctx, id));
  }

  // ── Edición ──────────────────────────────────────────────────
  create(input: SaveAutomationRule): Promise<AutomationRuleDto> {
    const ctx = this.access.current();
    this.access.assert(ctx, 'automations.manage');
    return this.tenantDb.run(async (tx) => {
      await this.validate(tx, ctx, input);
      const id = newId();
      await tx.automationRule.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          name: input.name,
          nameKey: normalizeText(input.name).slice(0, 120),
          entityType: input.entityType,
          ownerId: ctx.memberId as string,
          updatedBy: ctx.memberId,
        },
      });
      const versionId = await this.addVersion(tx, ctx, id, 1, input);
      await tx.automationRule.update({ where: { id }, data: { currentVersionId: versionId } });
      await this.record(tx, 'automation_rule.created', id, {
        name: input.name,
        entityType: input.entityType,
      });
      return this.detail(tx, ctx, id);
    });
  }

  /**
   * Un cambio de disparador, condiciones, acciones u opciones crea otra versión (las ejecuciones en
   * curso siguen con la suya). Quien la guarda pasa a ser su responsable: la regla actúa con sus
   * permisos.
   */
  update(id: string, input: SaveAutomationRule): Promise<AutomationRuleDto> {
    const ctx = this.access.current();
    this.access.assert(ctx, 'automations.manage');
    return this.tenantDb.run(async (tx) => {
      const rule = await this.lock(tx, id, input.version);
      if (rule.entityType !== input.entityType) throw invalid('entityType', 'immutable');
      const current = rule.currentVersionId
        ? await tx.automationRuleVersion.findUnique({ where: { id: rule.currentVersionId } })
        : null;
      const changed = !current || !sameContent(current, input);
      if (changed) await this.validate(tx, ctx, input);
      let currentVersionId = rule.currentVersionId;
      if (changed) {
        const last = await tx.automationRuleVersion.aggregate({
          where: { ruleId: id },
          _max: { version: true },
        });
        currentVersionId = await this.addVersion(tx, ctx, id, (last._max.version ?? 0) + 1, input);
      }
      await tx.automationRule.update({
        where: { id },
        data: {
          name: input.name,
          nameKey: normalizeText(input.name).slice(0, 120),
          currentVersionId,
          ...(changed ? { ownerId: ctx.memberId as string, consecutiveFailures: 0 } : {}),
          updatedBy: ctx.memberId,
          version: { increment: 1 },
        },
      });
      await this.record(tx, 'automation_rule.updated', id, {
        name: input.name,
        newVersion: changed,
      });
      return this.detail(tx, ctx, id);
    });
  }

  delete(id: string): Promise<void> {
    const ctx = this.access.current();
    this.access.assert(ctx, 'automations.manage');
    return this.tenantDb.run(async (tx) => {
      await this.lock(tx, id);
      await tx.automationRule.update({
        where: { id },
        data: {
          deletedAt: this.clock.now(),
          status: 'paused',
          updatedBy: ctx.memberId,
          version: { increment: 1 },
        },
      });
      await this.record(tx, 'automation_rule.deleted', id);
    });
  }

  // ── Estado ───────────────────────────────────────────────────
  impact(id: string): Promise<RuleImpact> {
    const ctx = this.access.current();
    this.access.assert(ctx, 'automations.manage');
    return this.tenantDb.run(async (tx) => {
      const rule = await this.engine.ruleWithVersion(tx, id);
      if (!rule) throw new AppError(ErrorCode.notFound);
      const where = await this.conditionsWhere(tx, rule, ctx);
      const matching = await this.records.count(tx, rule.entityType, where);
      const options = AutomationOptionsSchema.parse(rule.current.options ?? {});
      return {
        matching,
        overLimit: matching > AUTOMATION_LIMITS.existingRecords,
        applyToExisting: options.applyToExisting,
      };
    });
  }

  /** Activa (también una regla pausada o con errores). Con "aplicar a existentes", crea sus ejecuciones. */
  activate(id: string, version: number): Promise<AutomationRuleDto> {
    const ctx = this.access.current();
    this.access.assert(ctx, 'automations.manage');
    return this.tenantDb.run(async (tx) => {
      await this.lock(tx, id, version);
      const rule = await this.engine.ruleWithVersion(tx, id);
      if (!rule) throw new AppError(ErrorCode.notFound);
      if (rule.status === 'active') return this.detail(tx, ctx, id);
      // Se revalida con los permisos de quien activa, que pasa a ser responsable.
      const content = toContent(rule.entityType, rule.current);
      await this.validate(tx, ctx, content);
      await tx.automationRule.update({
        where: { id },
        data: {
          status: 'active',
          pausedReason: null,
          consecutiveFailures: 0,
          ownerId: ctx.memberId as string,
          updatedBy: ctx.memberId,
          version: { increment: 1 },
        },
      });
      let existing = 0;
      if (content.options.applyToExisting) {
        const where = await this.conditionsWhere(tx, rule, ctx);
        const ids = await this.records.ids(
          tx,
          rule.entityType,
          where,
          AUTOMATION_LIMITS.existingRecords + 1,
        );
        if (ids.length > AUTOMATION_LIMITS.existingRecords) {
          throw new AppError(ErrorCode.conflict, undefined, [
            { path: 'options.applyToExisting', code: 'too_many_records' },
          ]);
        }
        existing = await this.engine.createRuns(
          tx,
          { ...rule, ownerId: ctx.memberId as string },
          `existing:${rule.current.id}`,
          ids,
        );
      }
      await this.record(tx, 'automation_rule.activated', id, { existing });
      return this.detail(tx, ctx, id);
    });
  }

  pause(id: string, version: number): Promise<AutomationRuleDto> {
    const ctx = this.access.current();
    this.access.assert(ctx, 'automations.manage');
    return this.tenantDb.run(async (tx) => {
      const rule = await this.lock(tx, id, version);
      if (rule.status === 'active') {
        await tx.automationRule.update({
          where: { id },
          data: {
            status: 'paused',
            pausedReason: 'manual',
            updatedBy: ctx.memberId,
            version: { increment: 1 },
          },
        });
        await this.record(tx, 'automation_rule.paused', id, { reason: 'manual' });
      }
      return this.detail(tx, ctx, id);
    });
  }

  // ── Probar ───────────────────────────────────────────────────
  /** Qué haría la regla con un registro, sin ejecutar nada. */
  test(input: RuleContent & { name: string }, recordId: string): Promise<TestRuleResult> {
    const ctx = this.access.current();
    this.access.assert(ctx, 'automations.manage');
    return this.tenantDb.run(async (tx) => {
      await this.validate(tx, ctx, input);
      const record = await this.records.load(tx, input.entityType, recordId);
      if (!record) throw new AppError(ErrorCode.notFound);
      const { timezone } = await tx.orgSettings.findFirstOrThrow({ select: { timezone: true } });
      const cctx = { memberId: ctx.memberId as string, now: this.clock.now(), timezone };
      const conditions = await Promise.all(
        input.conditions.map(async (c, index) => ({
          index,
          met: await this.records.matches(tx, input.entityType, recordId, [c], cctx),
        })),
      );
      const actions = await Promise.all(
        input.actions.map((a, index) => this.describe(tx, ctx, record, a, index)),
      );
      return {
        record: { id: record.id, name: record.name },
        conditionsMet: conditions.every((c) => c.met),
        conditions,
        actions,
      };
    });
  }

  private async describe(
    tx: Tx,
    ctx: AccessContext,
    record: RecordInfo,
    a: AutomationAction,
    index: number,
  ): Promise<TestRuleResult['actions'][number]> {
    const params: Record<string, string> = {};
    let problem: string | null = null;
    const memberName = async (id: string | null | undefined) =>
      id ? ((await this.lookups.memberRefs(tx, [id])).get(id)?.name ?? '—') : '—';
    for (const k of recordPermissions(record.entityType, a)) {
      if (!this.access.allows(ctx, k, { ownerId: record.ownerId, teamId: record.teamId }))
        problem = 'outside_scope';
    }
    if (a.delayMinutes) params.delayMinutes = String(a.delayMinutes);
    switch (a.type) {
      case 'create_task':
        params.subject = a.subject;
        params.assignee = await memberName(a.assignee === 'member' ? a.memberId : record.ownerId);
        params.dueInDays = String(a.dueInDays);
        break;
      case 'assign_owner': {
        let next: string | null = null;
        if (a.mode === 'member') next = a.memberId ?? null;
        if (a.mode === 'pool' && a.poolId) next = await this.pools.next(tx, a.poolId, true);
        if (a.mode === 'customer_owner' && record.partyId && record.entityType !== 'party') {
          next =
            (await tx.party.findFirst({ where: { id: record.partyId }, select: { ownerId: true } }))
              ?.ownerId ?? null;
        }
        params.member = await memberName(next);
        if (!next) problem ??= a.mode === 'pool' ? 'pool_empty' : 'no_owner';
        else if (next === record.ownerId) problem ??= 'same_owner';
        break;
      }
      case 'set_field':
        params.field = a.field;
        params.value = a.value === null ? '' : String(a.value);
        break;
      case 'add_tag':
      case 'remove_tag':
        params.tag =
          (await tx.tag.findFirst({ where: { id: a.tagId }, select: { name: true } }))?.name ?? '—';
        break;
      case 'notify':
        params.message = a.message;
        params.to =
          a.to === 'role'
            ? 'role'
            : await memberName(a.to === 'owner' ? record.ownerId : a.memberId);
        break;
      case 'send_email':
        params.template =
          (
            await tx.emailTemplate.findFirst({
              where: { id: a.templateId },
              select: { name: true },
            })
          )?.name ?? '—';
        params.sender = await memberName(record.ownerId);
        params.to = record.email ?? '';
        if (!record.email) problem ??= 'no_email';
        break;
      case 'enroll_sequence':
      case 'unenroll_sequence':
        params.sequence =
          (await tx.sequence.findFirst({ where: { id: a.sequenceId }, select: { name: true } }))
            ?.name ?? '—';
        if (!sequenceEntityOf(record)) problem ??= 'not_enrollable';
        break;
      case 'start_renewal': {
        const renewal = await tx.renewal.findFirst({
          where: { contractedServiceId: record.id, status: 'upcoming' },
          select: { id: true },
        });
        if (!renewal) problem ??= 'no_renewal';
        break;
      }
    }
    return { index, type: a.type, effect: a.type, params, problem };
  }

  // ── Validación ───────────────────────────────────────────────
  private async validate(tx: Tx, ctx: AccessContext, rule: RuleContent): Promise<void> {
    const { entityType: entity, trigger, actions } = rule;
    if (!TRIGGERS_BY_ENTITY[entity].includes(trigger.type))
      throw invalid('trigger.type', 'unsupported');
    const fields = await this.records.definitions(tx, entity);
    const custom = (key: string) => fields.find((f) => `cf:${f.key}` === key);

    if (trigger.type === 'field_changed') {
      const cf = custom(trigger.field);
      if (cf?.isSensitive) throw invalid('trigger.field', 'sensitive_field');
      if (!cf && !AUTOMATION_CHANGE_FIELDS[entity].includes(trigger.field))
        throw invalid('trigger.field', 'unknown_field');
    }
    if (trigger.type === 'date_relative') {
      const cf = custom(trigger.field);
      if (cf && (cf.fieldType !== 'date' || cf.isSensitive))
        throw invalid('trigger.field', 'unknown_field');
      if (!cf && !AUTOMATION_DATE_FIELDS[entity].includes(trigger.field))
        throw invalid('trigger.field', 'unknown_field');
    }
    if (trigger.type === 'stage_changed' && trigger.stageIds.length > 0) {
      const n = await tx.pipelineStage.count({ where: { id: { in: trigger.stageIds } } });
      if (n !== new Set(trigger.stageIds).size) throw invalid('trigger.stageIds', 'not_found');
    }
    // Condiciones: mismo DSL que listados; lanza con campos u operadores desconocidos.
    for (const [i, c] of rule.conditions.entries()) {
      const keys = 'any' in c ? c.any.map((x) => x.field) : [c.field];
      if (keys.some((k) => custom(k)?.isSensitive))
        throw invalid(`conditions.${i}`, 'sensitive_field');
    }
    const { timezone } = await tx.orgSettings.findFirstOrThrow({ select: { timezone: true } });
    await this.records.where(tx, entity, rule.conditions, {
      memberId: ctx.memberId as string,
      now: this.clock.now(),
      timezone,
    });

    // Permisos de quien guarda: la regla no puede hacer lo que esa persona no puede.
    this.access.assert(ctx, 'automations.manage');
    for (const a of actions)
      for (const k of actionPermissions(entity, a)) this.access.assert(ctx, k);

    for (const [i, a] of actions.entries()) {
      const path = `actions.${i}`;
      if (!ACTIONS_BY_ENTITY[entity].includes(a.type)) throw invalid(`${path}.type`, 'unsupported');
      await this.references(tx, entity, a, path, custom);
      // Ciclos directos: la acción cambia lo que dispara la misma regla.
      const field = writes(a);
      const cycle =
        (trigger.type === 'updated' && field !== null) ||
        (trigger.type === 'field_changed' &&
          field ===
            (trigger.field.startsWith('cf:')
              ? `customFields.${trigger.field.slice(3)}`
              : trigger.field)) ||
        (trigger.type === 'owner_changed' && a.type === 'assign_owner') ||
        (trigger.type === 'status_changed' && a.type === 'set_field' && a.field === 'statusId') ||
        (trigger.type === 'stage_changed' && a.type === 'set_field' && a.field === 'stageId');
      if (cycle) throw invalid(path, 'automation_cycle');
    }
  }

  private async references(
    tx: Tx,
    entity: AutomationEntity,
    a: AutomationAction,
    path: string,
    custom: (key: string) => { isSensitive: boolean } | undefined,
  ): Promise<void> {
    const member = async (id: string | null | undefined, at: string) => {
      if (!id) return;
      const n = await tx.member.count({ where: { id, status: 'active', roleId: { not: null } } });
      if (n === 0) throw invalid(`${path}.${at}`, 'not_found');
    };
    switch (a.type) {
      case 'create_task':
        return member(a.assignee === 'member' ? a.memberId : null, 'memberId');
      case 'assign_owner':
        if (a.mode === 'member') await member(a.memberId, 'memberId');
        if (
          a.mode === 'pool' &&
          !(await tx.assignmentPool.count({ where: { id: a.poolId ?? '', deletedAt: null } }))
        ) {
          throw invalid(`${path}.poolId`, 'not_found');
        }
        if (a.mode === 'customer_owner' && (entity === 'lead' || entity === 'party')) {
          throw invalid(`${path}.mode`, 'unsupported');
        }
        return;
      case 'set_field': {
        const cf = a.field.startsWith('cf:') ? custom(a.field) : undefined;
        if (cf?.isSensitive) throw invalid(`${path}.field`, 'sensitive_field');
        if (!cf && !AUTOMATION_SET_FIELDS[entity].includes(a.field))
          throw invalid(`${path}.field`, 'unknown_field');
        return;
      }
      case 'add_tag':
      case 'remove_tag':
        if (!(await tx.tag.count({ where: { id: a.tagId } })))
          throw invalid(`${path}.tagId`, 'not_found');
        return;
      case 'notify':
        if (a.to === 'member') await member(a.memberId, 'memberId');
        if (a.to === 'role' && !(await tx.role.count({ where: { id: a.roleId ?? '' } }))) {
          throw invalid(`${path}.roleId`, 'not_found');
        }
        return;
      case 'send_email':
        if (!(await tx.emailTemplate.count({ where: { id: a.templateId } }))) {
          throw invalid(`${path}.templateId`, 'not_found');
        }
        return;
      case 'enroll_sequence':
      case 'unenroll_sequence': {
        const seq = await tx.sequence.findFirst({ where: { id: a.sequenceId, deletedAt: null } });
        if (!seq) throw invalid(`${path}.sequenceId`, 'not_found');
        const fits =
          (entity === 'lead' && seq.entityType === 'lead') ||
          (entity === 'opportunity' && seq.entityType === 'opportunity') ||
          (entity === 'party' && seq.entityType === 'person');
        if (!fits) throw invalid(`${path}.sequenceId`, 'wrong_entity');
        return;
      }
      case 'start_renewal':
        return;
    }
  }

  // ── Internas ─────────────────────────────────────────────────
  private async conditionsWhere(
    tx: Tx,
    rule: AutomationRule & { current: AutomationRuleVersion },
    ctx: AccessContext,
  ) {
    const { timezone } = await tx.orgSettings.findFirstOrThrow({ select: { timezone: true } });
    return this.records.where(
      tx,
      rule.entityType,
      rule.current.conditions as unknown as FilterItem[],
      {
        memberId: ctx.memberId as string,
        now: this.clock.now(),
        timezone,
      },
    );
  }

  private async lock(tx: Tx, id: string, version?: number): Promise<AutomationRule> {
    await tx.$queryRaw`SELECT id FROM automation_rule WHERE id = ${id}::uuid FOR UPDATE`;
    const rule = await tx.automationRule.findFirst({ where: { id, deletedAt: null } });
    if (!rule) throw new AppError(ErrorCode.notFound);
    if (version !== undefined && rule.version !== version)
      throw new AppError(ErrorCode.versionConflict);
    return rule;
  }

  private async addVersion(
    tx: Tx,
    ctx: AccessContext,
    ruleId: string,
    version: number,
    input: RuleContent,
  ): Promise<string> {
    const id = newId();
    await tx.automationRuleVersion.create({
      data: {
        id,
        organizationId: currentOrganizationId(),
        ruleId,
        version,
        trigger: input.trigger as unknown as Prisma.InputJsonValue,
        conditions: input.conditions as unknown as Prisma.InputJsonValue,
        actions: input.actions as unknown as Prisma.InputJsonValue,
        options: input.options as unknown as Prisma.InputJsonValue,
        createdBy: ctx.memberId,
      },
    });
    return id;
  }

  private record(tx: Tx, action: string, id: string, context?: Record<string, unknown>) {
    return this.audit.record(tx, {
      category: 'automation',
      action,
      entityType: 'automation_rule',
      entityId: id,
      ...(context ? { context: context as Prisma.InputJsonObject } : {}),
    });
  }

  private async rows(tx: Tx, rules: AutomationRule[]): Promise<AutomationRuleRow[]> {
    if (rules.length === 0) return [];
    const since = new Date(this.clock.now().getTime() - 7 * 24 * 60 * 60 * 1000);
    const stats = await tx.automationRun.groupBy({
      by: ['ruleId', 'status'],
      where: {
        ruleId: { in: rules.map((r) => r.id) },
        createdAt: { gte: since },
        status: { in: ['succeeded', 'failed'] },
      },
      _count: { _all: true },
    });
    const count = (ruleId: string, status: string) =>
      stats.find((s) => s.ruleId === ruleId && s.status === status)?._count._all ?? 0;
    const versions = await tx.automationRuleVersion.findMany({
      where: { id: { in: rules.map((r) => r.currentVersionId).filter((v): v is string => !!v) } },
      select: { id: true, trigger: true },
    });
    const owners = await this.lookups.memberRefs(
      tx,
      rules.map((r) => r.ownerId),
    );
    return rules.map((r) => ({
      id: r.id,
      name: r.name,
      entityType: r.entityType,
      status: r.status,
      triggerType:
        (
          versions.find((v) => v.id === r.currentVersionId)?.trigger as
            { type?: string } | undefined
        )?.type ?? '',
      owner: owners.get(r.ownerId) ?? {
        id: r.ownerId,
        name: '—',
        avatarUrl: null,
        isActive: false,
      },
      runs7d: count(r.id, 'succeeded') + count(r.id, 'failed'),
      errors7d: count(r.id, 'failed'),
      lastRunAt: r.lastRunAt?.toISOString() ?? null,
      pausedReason: r.pausedReason,
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  private async detail(tx: Tx, ctx: AccessContext, id: string): Promise<AutomationRuleDto> {
    const rule = await this.engine.ruleWithVersion(tx, id);
    if (!rule) throw new AppError(ErrorCode.notFound);
    const [row] = await this.rows(tx, [rule]);
    const content = toContent(rule.entityType, rule.current);
    return {
      ...(row as AutomationRuleRow),
      trigger: content.trigger,
      conditions: content.conditions,
      actions: content.actions,
      options: content.options,
      versionNumber: rule.current.version,
      consecutiveFailures: rule.consecutiveFailures,
      version: rule.version,
      can: { edit: this.access.has(ctx, 'automations.manage') },
    };
  }
}

function toContent(entityType: AutomationEntity, v: AutomationRuleVersion): RuleContent {
  return {
    entityType,
    trigger: v.trigger as unknown as AutomationTrigger,
    conditions: v.conditions as unknown as FilterItem[],
    actions: v.actions as unknown as AutomationAction[],
    options: AutomationOptionsSchema.parse(v.options ?? {}),
  };
}

function sameContent(v: AutomationRuleVersion, input: RuleContent): boolean {
  const json = (x: unknown) => JSON.stringify(x);
  return (
    json(v.trigger) === json(input.trigger) &&
    json(v.conditions) === json(input.conditions) &&
    json(v.actions) === json(input.actions) &&
    json(v.options) === json(input.options)
  );
}
