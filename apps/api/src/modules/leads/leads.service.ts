import { Inject, Injectable } from '@nestjs/common';
import {
  DomainEventType,
  ErrorCode,
  type BulkLeads,
  type BulkResult,
  type CreateLead,
  type DisqualifyLead,
  type HistoryEntry,
  type GroupsDto,
  type LeadDto,
  type LeadGroupQuery,
  type LeadPage,
  type LeadQuery,
  type ReopenLead,
  type TransferLead,
  type UpdateLead,
} from '@crm/contracts';
import type { Lead, Prisma } from '@crm/db';
import { matchKey, newId, normalizeText, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { groupCount } from '../../core/db/group-count';
import { keyset } from '../../core/db/keyset';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { Outbox } from '../../core/outbox/outbox';
import type { AccessContext } from '../access/access.service';
import { AuditService, diff } from '../audit/audit.service';
import { leadRef } from '../collaboration/record-key';
import { TimelineRecorder } from '../collaboration/timeline-recorder';
import { invalid, PartyWriter } from '../customers/party-writer';
import { CustomFieldsService } from '../customization/custom-fields.service';
import { LookupsService } from '../customization/lookups.service';
import { bulkCode, RequirementsService } from '../customization/requirements.service';
import { TagsService } from '../customization/tags.service';
import { SearchService } from '../search/search.service';
import { PreferencesService } from '../settings/preferences.service';
import { LeadAccess } from './lead-access';
import { leadSort, leadWhere, tabWhere } from './lead-filters';
import { LEAD_INCLUDE, LeadReader } from './lead-reader';
import { LeadStatusesService } from './lead-statuses.service';

const COUNT_LIMIT = 10_000;
const SEARCH_LIMIT = 1_000;
type Fields = Record<string, unknown>;
type Where = Prisma.LeadWhereInput;

const DATA_FIELDS = [
  'firstName',
  'lastName',
  'companyName',
  'jobTitle',
  'city',
  'countryCode',
  'website',
  'sourceId',
  'sourceDetail',
] as const;

const pick = (input: Fields, keys: readonly string[]): Fields =>
  Object.fromEntries(keys.filter((k) => input[k] !== undefined).map((k) => [k, input[k]]));

/** Nombre a mostrar: la persona o, si no tiene, la empresa. */
export const leadName = (l: {
  firstName?: string | null;
  lastName?: string | null;
  companyName?: string | null;
}): string => [l.firstName, l.lastName].filter(Boolean).join(' ') || l.companyName || '';

export const leadNameColumns = (l: Parameters<typeof leadName>[0]) => {
  const displayName = leadName(l);
  return {
    displayName,
    nameKey: normalizeText(displayName).slice(0, 300),
    companyKey: l.companyName ? matchKey(l.companyName, 'company').slice(0, 300) || null : null,
  };
};

const normalizeWebsite = (website: string | null | undefined): string | null | undefined => {
  if (!website) return website;
  const url = /^https?:\/\//i.test(website) ? website : `https://${website}`;
  if (!URL.canParse(url)) throw invalid('website', 'invalid_url');
  return url;
};

@Injectable()
export class LeadsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: LeadAccess,
    private readonly reader: LeadReader,
    private readonly statuses: LeadStatusesService,
    private readonly writer: PartyWriter,
    private readonly tags: TagsService,
    private readonly fields: CustomFieldsService,
    private readonly requirements: RequirementsService,
    private readonly lookups: LookupsService,
    private readonly search: SearchService,
    private readonly preferences: PreferencesService,
    private readonly timeline: TimelineRecorder,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  // ── Lectura ──────────────────────────────────────────────────
  query(query: LeadQuery): Promise<LeadPage> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const conditions = await this.conditions(tx, ctx, query);
      const page = keyset(leadSort(query.sort), query.cursor, query.limit);
      const rows = await tx.lead.findMany({
        where: { AND: [...conditions, ...(page.where ? [page.where as Where] : [])] },
        orderBy: page.orderBy as Prisma.LeadOrderByWithRelationInput[],
        take: page.take,
        include: LEAD_INCLUDE,
      });
      const { items, nextCursor } = page.page(rows);
      const total = query.cursor
        ? null
        : await tx.lead.count({ where: { AND: conditions }, take: COUNT_LIMIT + 1 });
      return {
        items: await this.reader.rows(tx, ctx, items),
        nextCursor,
        total: total === null ? null : Math.min(total, COUNT_LIMIT),
        totalCapped: total !== null && total > COUNT_LIMIT,
      };
    });
  }

  /** Agrupación de la tabla: cantidad por valor, con los mismos filtros que el listado. */
  groups(query: LeadGroupQuery): Promise<GroupsDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) =>
      groupCount(
        (args) => tx.lead.groupBy(args as never) as never,
        query.groupBy,
        {
          AND: await this.conditions(tx, ctx, query),
        },
        (ids) => this.lookups.memberRefs(tx, ids),
      ),
    );
  }

  private async conditions(
    tx: Tx,
    ctx: AccessContext,
    query: Pick<LeadQuery, 'tab' | 'filters' | 'q'>,
  ): Promise<Where[]> {
    const { timezone } = await this.preferences.effective(tx, ctx.memberId);
    const fields = await this.fields.filterable(
      tx,
      'lead',
      this.access.has(ctx, 'fields.sensitive.view'),
    );
    const filters = { memberId: ctx.memberId, now: this.clock.now(), timezone, fields };
    const conditions: Where[] = [
      this.access.where(ctx),
      { deletedAt: null },
      tabWhere(query.tab, filters),
      ...leadWhere(query.filters, filters),
    ];
    if (query.q) {
      const ids = await this.search.ids(tx, ctx, 'lead', 'leads.view', query.q, SEARCH_LIMIT);
      conditions.push({ id: { in: ids } });
    }
    return conditions;
  }

  get(id: string): Promise<LeadDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.access.load(tx, ctx, id);
      return this.reader.detail(tx, ctx, id);
    });
  }

  history(id: string, cursor: string | undefined, limit: number) {
    const ctx = this.access.current();
    if (!this.access.has(ctx, 'audit.view')) throw new AppError(ErrorCode.forbidden);
    return this.tenantDb.run(async (tx) => {
      await this.access.load(tx, ctx, id);
      const page = keyset([{ field: 'occurredAt', dir: 'desc', date: true }], cursor, limit);
      const rows = await tx.auditLog.findMany({
        where: {
          AND: [
            { entityType: 'lead', entityId: id },
            (page.where ?? {}) as Prisma.AuditLogWhereInput,
          ],
        },
        orderBy: page.orderBy as Prisma.AuditLogOrderByWithRelationInput[],
        take: page.take,
      });
      const { items, nextCursor } = page.page(rows);
      const members = await this.lookups.memberRefs(
        tx,
        items.filter((r) => r.actorType === 'member').map((r) => r.actorId),
      );
      return {
        items: items.map((r): HistoryEntry => ({
          id: r.id,
          occurredAt: r.occurredAt.toISOString(),
          action: r.action,
          actorType: r.actorType,
          actor: members.get(r.actorId ?? '') ?? null,
          changes: (r.changes ?? {}) as Record<string, unknown>,
        })),
        nextCursor,
      };
    });
  }

  // ── Escritura ────────────────────────────────────────────────
  create(input: CreateLead): Promise<LeadDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const id = await this.createIn(tx, ctx, input);
      return this.reader.detail(tx, ctx, id);
    });
  }

  /** Alta dentro de una transacción ajena (importación). */
  async createIn(tx: Tx, ctx: AccessContext, input: CreateLead): Promise<string> {
    const ownerId = input.ownerId ?? ctx.memberId;
    if (ownerId !== ctx.memberId && !this.access.has(ctx, 'leads.assign')) {
      throw new AppError(ErrorCode.forbidden);
    }
    await this.writer.assertAssignees(tx, { ownerId, teamId: input.teamId });
    await this.assertSource(tx, input.sourceId);
    const status = input.statusId
      ? await this.statuses.selectable(tx, input.statusId)
      : await this.statuses.initial(tx);
    const customFields = await this.fields.apply(
      tx,
      await this.fields.definitions(tx, 'lead'),
      {},
      input.customFields,
      { creating: true, seesSensitive: this.access.has(ctx, 'fields.sensitive.view') },
    );
    const id = newId();
    const now = this.clock.now();
    const data = pick(input, DATA_FIELDS);
    await tx.lead.create({
      data: {
        ...data,
        customFields: customFields as Prisma.InputJsonObject,
        website: normalizeWebsite(input.website) ?? null,
        id,
        organizationId: currentOrganizationId(),
        ...leadNameColumns(input),
        statusId: status.id,
        statusChangedAt: now,
        qualifiedAt: status.category === 'qualified' ? now : null,
        ownerId,
        teamId: input.teamId ?? null,
        createdBy: ctx.memberId,
        updatedBy: ctx.memberId,
      } as Prisma.LeadUncheckedCreateInput,
    });
    await tx.leadStatusHistory.create({
      data: {
        id: newId(),
        organizationId: currentOrganizationId(),
        leadId: id,
        fromStatusId: null,
        toStatusId: status.id,
        changedAt: now,
        changedBy: ctx.memberId,
      },
    });
    if (input.contactPoints) {
      await this.writer.setContactPoints(tx, leadRef(id), input.contactPoints, { fresh: true });
    }
    if (input.tagIds?.length) await this.tags.assign(tx, [id], input.tagIds, [], 'leadId');
    // E8: lo que exige el estado inicial.
    await this.requirements.checkLead(tx, id, { entered: ['lead_status'] });
    if (input.note) await this.addNote(tx, ctx, id, input.note);
    await this.audit.record(tx, {
      category: 'data',
      action: 'lead.created',
      entityType: 'lead',
      entityId: id,
      changes: diff<Fields>({}, { name: leadName(input), ownerId, statusId: status.id }),
    });
    await this.timeline.add(tx, { type: 'created', partyIds: [], leadIds: [id] });
    await this.index(tx, id);
    await this.emit(tx, DomainEventType.leadCreated, id, { ownerId });
    return id;
  }

  update(id: string, { version, ...input }: UpdateLead): Promise<LeadDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.updateIn(tx, ctx, id, input, version);
      return this.reader.detail(tx, ctx, id);
    });
  }

  /** Dentro de una transacción ajena (importación). Sin `version`, se aplica sobre la actual. */
  async updateIn(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    input: Omit<UpdateLead, 'version'>,
    version?: number,
  ): Promise<void> {
    const lead = await this.editable(tx, ctx, id, 'leads.edit');
    if (version !== undefined && lead.version !== version) {
      throw new AppError(ErrorCode.versionConflict);
    }
    if (input.sourceId !== lead.sourceId) await this.assertSource(tx, input.sourceId);
    const changes: Fields = pick(input, DATA_FIELDS);
    if (input.website !== undefined) changes.website = normalizeWebsite(input.website);
    const next = { ...lead, ...changes } as Lead;
    if (!leadName(next)) throw invalid('firstName', 'name_required');
    const before: Fields = { ...lead };
    const after: Fields = { ...changes };
    if (input.contactPoints) {
      before.contactPoints = await this.contacts(tx, id);
      await this.writer.setContactPoints(tx, leadRef(id), input.contactPoints);
      after.contactPoints = await this.contacts(tx, id);
    }
    if (input.tagIds) {
      const current = await this.tagIds(tx, id);
      await this.tags.assign(
        tx,
        [id],
        input.tagIds.filter((t) => !current.includes(t)),
        current.filter((t) => !input.tagIds?.includes(t)),
        'leadId',
      );
      before.tagIds = current;
      after.tagIds = await this.tagIds(tx, id);
    }
    const touched = Object.keys(after);
    if (input.contactPoints) {
      touched.push('email', 'phone');
    }
    if (input.customFields) {
      const current = lead.customFields as Fields;
      const values = await this.fields.apply(
        tx,
        await this.fields.definitions(tx, 'lead'),
        current,
        input.customFields,
        { creating: false, seesSensitive: this.access.has(ctx, 'fields.sensitive.view') },
      );
      changes.customFields = values;
      for (const key of Object.keys(input.customFields)) {
        before[`customFields.${key}`] = current[key] ?? null;
        after[`customFields.${key}`] = values[key] ?? null;
        touched.push(`cf:${key}`);
      }
    }
    const audited = diff<Fields>(before, after);
    await tx.lead.update({
      where: { id },
      data: {
        ...(changes as Prisma.LeadUncheckedUpdateInput),
        ...leadNameColumns(next),
        updatedBy: ctx.memberId,
        version: { increment: 1 },
      },
    });
    // E8: no se vacía lo que exige el estado actual.
    await this.requirements.checkLead(tx, id, { entered: [], touched });
    if (Object.keys(audited).length > 0) {
      await this.audit.record(tx, {
        category: 'data',
        action: 'lead.updated',
        entityType: 'lead',
        entityId: id,
        changes: audited,
      });
      await this.emit(tx, DomainEventType.leadUpdated, id, { fields: Object.keys(audited) });
    }
    await this.index(tx, id);
  }

  transfer(id: string, input: TransferLead): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.writer.assertAssignees(tx, input);
      await this.assign(tx, ctx, id, input, input.version);
    });
  }

  setStatus(id: string, statusId: string, version: number): Promise<LeadDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.changeStatus(tx, ctx, id, statusId, version);
      return this.reader.detail(tx, ctx, id);
    });
  }

  disqualify(id: string, input: DisqualifyLead): Promise<LeadDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.disqualifyIn(tx, ctx, id, input.reasonId, input.comment ?? null, input.version);
      return this.reader.detail(tx, ctx, id);
    });
  }

  /** Un descartado vuelve al estado inicial u otro abierto. */
  reopen(id: string, input: ReopenLead): Promise<LeadDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const lead = await this.access.load(tx, ctx, id, 'leads.edit', { lock: true });
      if (lead.version !== input.version) throw new AppError(ErrorCode.versionConflict);
      const current = await tx.leadStatus.findFirstOrThrow({ where: { id: lead.statusId } });
      if (current.category !== 'disqualified') throw new AppError(ErrorCode.conflict);
      const next = input.statusId
        ? await this.statuses.selectable(tx, input.statusId)
        : await this.statuses.initial(tx);
      await this.moveTo(tx, ctx, lead, next.id, {
        disqualifyReasonId: null,
        disqualifyComment: null,
        disqualifiedAt: null,
      });
      await this.timeline.add(tx, { type: 'reopened', partyIds: [], leadIds: [id] });
      await this.emit(tx, DomainEventType.leadReopened, id, {});
      return this.reader.detail(tx, ctx, id);
    });
  }

  delete(id: string): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run((tx) => this.trash(tx, ctx, id));
  }

  restore(id: string): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run((tx) => this.untrash(tx, ctx, id));
  }

  /** Cada lead se evalúa por separado: los que no se pueden cambiar no detienen al resto. */
  bulk({ ids, action }: BulkLeads): Promise<BulkResult> {
    const ctx = this.access.current();
    return this.tenantDb.run(
      async (tx) => {
        if (action.type === 'assign') await this.writer.assertAssignees(tx, action);
        if (action.type === 'distribute') {
          for (const ownerId of action.memberIds)
            await this.writer.assertAssignees(tx, { ownerId });
        }
        if (action.type === 'status') await this.statuses.selectable(tx, action.statusId);
        const result: BulkResult = { done: [], failed: [] };
        // El reparto sigue el orden recibido; el resto, un orden estable para no bloquearse.
        const order = action.type === 'distribute' ? ids : [...ids].sort();
        for (const [i, id] of order.entries()) {
          try {
            switch (action.type) {
              case 'assign':
                await this.assign(tx, ctx, id, action);
                break;
              case 'distribute':
                await this.assign(tx, ctx, id, {
                  ownerId: action.memberIds[i % action.memberIds.length],
                });
                break;
              case 'status':
                await this.changeStatus(tx, ctx, id, action.statusId);
                break;
              case 'disqualify':
                await this.disqualifyIn(tx, ctx, id, action.reasonId, action.comment ?? null);
                break;
              case 'tags':
                await this.setTags(tx, ctx, id, action.add, action.remove);
                break;
              case 'delete':
                await this.trash(tx, ctx, id);
                break;
              case 'restore':
                await this.untrash(tx, ctx, id);
                break;
            }
            result.done.push(id);
          } catch (error) {
            if (!(error instanceof AppError)) throw error;
            result.failed.push({ id, code: bulkCode(error) });
          }
        }
        return result;
      },
      { timeoutMs: 60_000 },
    );
  }

  // ── Compartido con la conversión ─────────────────────────────
  /** Un lead que todavía se puede modificar: ni convertido ni en la papelera. */
  async editable(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    permission: Parameters<LeadAccess['load']>[3],
  ): Promise<Lead> {
    const lead = await this.access.load(tx, ctx, id, permission, { lock: true });
    const status = await tx.leadStatus.findFirstOrThrow({ where: { id: lead.statusId } });
    if (status.category === 'converted') {
      throw new AppError(ErrorCode.conflict, undefined, [{ path: 'id', code: 'lead_converted' }]);
    }
    return lead;
  }

  /** Cambia de estado y deja constancia en el historial, la auditoría y la línea de tiempo. */
  async moveTo(
    tx: Tx,
    ctx: AccessContext,
    lead: Lead,
    statusId: string,
    extra: Prisma.LeadUncheckedUpdateInput = {},
  ): Promise<void> {
    const now = this.clock.now();
    // E8: lo que exige el estado de destino, antes de escribir nada.
    await this.requirements.assertLead(tx, { ...lead, statusId }, { entered: ['lead_status'] });
    const [from, to] = await Promise.all([
      tx.leadStatus.findFirstOrThrow({ where: { id: lead.statusId } }),
      tx.leadStatus.findFirstOrThrow({ where: { id: statusId } }),
    ]);
    await tx.lead.update({
      where: { id: lead.id },
      data: {
        ...extra,
        statusId,
        statusChangedAt: now,
        ...(to.category === 'qualified' && !lead.qualifiedAt ? { qualifiedAt: now } : {}),
        updatedBy: ctx.memberId,
        version: { increment: 1 },
      },
    });
    await tx.leadStatusHistory.create({
      data: {
        id: newId(),
        organizationId: currentOrganizationId(),
        leadId: lead.id,
        fromStatusId: from.id,
        toStatusId: to.id,
        changedAt: now,
        changedBy: ctx.memberId,
      },
    });
    await this.audit.record(tx, {
      category: 'data',
      action: 'lead.status_changed',
      entityType: 'lead',
      entityId: lead.id,
      changes: {
        statusId: { from: from.id, to: to.id },
        ...(typeof extra.disqualifyReasonId === 'string'
          ? { disqualifyReasonId: { from: lead.disqualifyReasonId, to: extra.disqualifyReasonId } }
          : {}),
      },
    });
    await this.timeline.add(tx, {
      type: 'status_changed',
      partyIds: [],
      leadIds: [lead.id],
      payload: { from: from.name, to: to.name } as Prisma.InputJsonObject,
    });
    await this.emit(tx, DomainEventType.leadStatusChanged, lead.id, {
      from: from.id,
      to: to.id,
      category: to.category,
    });
  }

  async index(tx: Tx, id: string): Promise<void> {
    const lead = await tx.lead.findFirstOrThrow({ where: { id }, include: LEAD_INCLUDE });
    await this.search.index(tx, {
      entityType: 'lead',
      entityId: id,
      title: lead.displayName,
      subtitle: lead.companyName && lead.companyName !== lead.displayName ? lead.companyName : null,
      text: [
        lead.companyName ?? '',
        ...lead.contactPoints.map((c) => c.value),
        this.fields.searchText(await this.fields.definitions(tx, 'lead'), lead.customFields),
      ],
      ownerId: lead.ownerId,
      teamId: lead.teamId,
      updatedAt: lead.updatedAt,
    });
  }

  emit(tx: Tx, eventType: DomainEventType, entityId: string, payload: Prisma.InputJsonObject) {
    return this.outbox.record(tx, { eventType, entityType: 'lead', entityId, payload });
  }

  // ── Internos ─────────────────────────────────────────────────
  async changeStatus(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    statusId: string,
    version?: number,
  ): Promise<void> {
    const lead = await this.editable(tx, ctx, id, 'leads.edit');
    if (version !== undefined && lead.version !== version) {
      throw new AppError(ErrorCode.versionConflict);
    }
    const current = await tx.leadStatus.findFirstOrThrow({ where: { id: lead.statusId } });
    // Un descartado vuelve con "Reabrir".
    if (current.category === 'disqualified') throw new AppError(ErrorCode.conflict);
    await this.statuses.selectable(tx, statusId);
    if (lead.statusId === statusId) return;
    await this.moveTo(tx, ctx, lead, statusId);
  }

  async disqualifyIn(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    reasonId: string,
    comment: string | null,
    version?: number,
  ): Promise<void> {
    const lead = await this.editable(tx, ctx, id, 'leads.edit');
    if (version !== undefined && lead.version !== version) {
      throw new AppError(ErrorCode.versionConflict);
    }
    const reason = await tx.listValue.count({
      where: { id: reasonId, listKey: 'disqualify_reason', isActive: true },
    });
    if (reason === 0) throw invalid('reasonId', 'not_found');
    const target = await this.statuses.ofCategory(tx, 'disqualified');
    if (lead.statusId === target.id) return;
    await this.moveTo(tx, ctx, lead, target.id, {
      disqualifyReasonId: reasonId,
      disqualifyComment: comment,
      disqualifiedAt: this.clock.now(),
    });
    await this.timeline.add(tx, {
      type: 'disqualified',
      partyIds: [],
      leadIds: [id],
      payload: { reasonId, comment },
    });
    await this.emit(tx, DomainEventType.leadDisqualified, id, { reasonId });
  }

  async assign(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    { ownerId, teamId }: { ownerId?: string | undefined; teamId?: string | null | undefined },
    version?: number,
  ): Promise<void> {
    const lead = await this.editable(tx, ctx, id, 'leads.assign');
    if (version !== undefined && lead.version !== version) {
      throw new AppError(ErrorCode.versionConflict);
    }
    const changes = diff<Fields>(lead, {
      ...(ownerId === undefined ? {} : { ownerId }),
      ...(teamId === undefined ? {} : { teamId }),
    });
    if (Object.keys(changes).length === 0) return;
    await tx.lead.update({
      where: { id },
      data: { ownerId, teamId, updatedBy: ctx.memberId, version: { increment: 1 } },
    });
    await this.audit.record(tx, {
      category: 'assignment',
      action: 'lead.transferred',
      entityType: 'lead',
      entityId: id,
      changes,
    });
    if (changes.ownerId) {
      const names = await this.lookups.memberRefs(tx, [lead.ownerId, ownerId]);
      await this.timeline.add(tx, {
        type: 'owner_changed',
        partyIds: [],
        leadIds: [id],
        payload: {
          from: names.get(lead.ownerId)?.name ?? null,
          to: names.get(ownerId ?? '')?.name ?? null,
        },
      });
    }
    await this.index(tx, id);
    await this.emit(tx, DomainEventType.leadOwnerChanged, id, changes);
  }

  async setTags(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    add: string[],
    remove: string[],
  ): Promise<void> {
    await this.editable(tx, ctx, id, 'leads.edit');
    const before = await this.tagIds(tx, id);
    await this.tags.assign(tx, [id], add, remove, 'leadId');
    const changes = diff<Fields>({ tagIds: before }, { tagIds: await this.tagIds(tx, id) });
    if (Object.keys(changes).length === 0) return;
    await this.audit.record(tx, {
      category: 'data',
      action: 'lead.updated',
      entityType: 'lead',
      entityId: id,
      changes,
    });
    // Las automatizaciones (E11) pueden dispararse con el cambio de etiquetas.
    await this.emit(tx, DomainEventType.leadUpdated, id, { fields: ['tagIds'] });
  }

  async trash(tx: Tx, ctx: AccessContext, id: string): Promise<void> {
    const lead = await this.editable(tx, ctx, id, 'leads.delete');
    await tx.lead.update({
      where: { id },
      data: { deletedAt: this.clock.now(), deletedBy: ctx.memberId, version: { increment: 1 } },
    });
    await this.search.remove(tx, 'lead', [id]);
    await this.lifecycle(tx, lead, 'deleted', DomainEventType.leadDeleted);
  }

  private async untrash(tx: Tx, ctx: AccessContext, id: string): Promise<void> {
    const lead = await this.access.load(tx, ctx, id, 'leads.delete', {
      lock: true,
      deleted: true,
    });
    await tx.lead.update({
      where: { id },
      data: { deletedAt: null, deletedBy: null, version: { increment: 1 } },
    });
    await this.index(tx, id);
    await this.lifecycle(tx, lead, 'restored', DomainEventType.leadRestored);
  }

  private async lifecycle(
    tx: Tx,
    lead: Lead,
    type: 'deleted' | 'restored',
    event: DomainEventType,
  ): Promise<void> {
    await this.audit.record(tx, {
      category: 'data',
      action: `lead.${type}`,
      entityType: 'lead',
      entityId: lead.id,
      context: { name: lead.displayName },
    });
    await this.timeline.add(tx, { type, partyIds: [], leadIds: [lead.id] });
    await this.emit(tx, event, lead.id, {});
  }

  /** Nota de la captura rápida: compartida, como texto simple. */
  private async addNote(tx: Tx, ctx: AccessContext, leadId: string, text: string): Promise<void> {
    const organizationId = currentOrganizationId();
    const id = newId();
    const body = {
      type: 'doc',
      content: text
        .split(/\n+/)
        .filter((line) => line.trim())
        .map((line) => ({ type: 'paragraph', content: [{ type: 'text', text: line }] })),
    };
    await tx.note.create({
      data: {
        id,
        organizationId,
        body,
        bodyText: text.trim(),
        visibility: 'shared',
        isPinned: false,
        authorId: ctx.memberId,
      },
    });
    await tx.noteLink.create({ data: { id: newId(), organizationId, noteId: id, leadId } });
    await this.timeline.add(tx, {
      type: 'note_added',
      partyIds: [],
      leadIds: [leadId],
      source: { type: 'note', id },
    });
  }

  private async assertSource(tx: Tx, sourceId: string | null | undefined): Promise<void> {
    if (!sourceId) return;
    const found = await tx.listValue.count({
      where: { id: sourceId, listKey: 'lead_source', isActive: true },
    });
    if (found === 0) throw invalid('sourceId', 'not_found');
  }

  private async contacts(tx: Tx, leadId: string) {
    return tx.contactPoint.findMany({
      where: { leadId },
      orderBy: { sort: 'asc' },
      select: { type: true, label: true, value: true, isPrimary: true },
    });
  }

  private async tagIds(tx: Tx, leadId: string): Promise<string[]> {
    const rows = await tx.tagAssignment.findMany({ where: { leadId }, orderBy: { tagId: 'asc' } });
    return rows.map((t) => t.tagId);
  }
}
