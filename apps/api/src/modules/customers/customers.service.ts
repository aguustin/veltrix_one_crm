import { Inject, Injectable } from '@nestjs/common';
import {
  DomainEventType,
  PARTY_FIELD_ENTITIES,
  ErrorCode,
  type BulkCustomers,
  type BulkResult,
  type CreateCustomer,
  type CustomerDto,
  type CustomerPage,
  type CustomerGroupQuery,
  type CustomerQuery,
  type GroupsDto,
  type HistoryEntry,
  type TransferCustomer,
  type UpdateCustomer,
} from '@crm/contracts';
import type { Party, Prisma } from '@crm/db';
import { newId, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { groupCount } from '../../core/db/group-count';
import { keyset } from '../../core/db/keyset';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { Outbox } from '../../core/outbox/outbox';
import type { AccessContext } from '../access/access.service';
import { AuditService, diff } from '../audit/audit.service';
import { TimelineRecorder } from '../collaboration/timeline-recorder';
import { CustomFieldsService } from '../customization/custom-fields.service';
import { LookupsService } from '../customization/lookups.service';
import { TagsService } from '../customization/tags.service';
import { SearchService } from '../search/search.service';
import { PreferencesService } from '../settings/preferences.service';
import { customerSort, customerWhere } from './customer-filters';
import { CustomerReader, dateOnly, ROW_INCLUDE } from './customer-reader';
import { PartyAccess } from './party-access';
import { invalid, nameColumns, PartyWriter, personName } from './party-writer';
import { RelationsService } from './relations.service';

const COUNT_LIMIT = 10_000;
const SEARCH_LIMIT = 1_000;
const MEMBER_ACTOR = 'member';

type Fields = Record<string, unknown>;

/** Campos cuyo cambio se muestra en la línea de tiempo; el resto queda sólo en la auditoría. */
const KEY_FIELDS = new Set([
  'displayName',
  'legalName',
  'taxId',
  'domain',
  'website',
  'jobTitle',
  'industryId',
  'segmentId',
  'structureType',
  'parentCompanyId',
]);
const COMPANY_FIELDS = [
  'legalName',
  'taxId',
  'taxIdType',
  'domain',
  'website',
  'sizeId',
  'structureType',
  'parentCompanyId',
] as const;
const PERSON_FIELDS = ['firstName', 'lastName', 'jobTitle', 'socialProfiles'] as const;
const PARTY_FIELDS = [
  'relationshipStatus',
  'industryId',
  'segmentId',
  'paymentTermsId',
  'preferredCurrency',
  'preferredLocale',
  'commercialConditions',
  'preferences',
] as const;

const pick = <K extends string>(source: object, keys: readonly K[]): Partial<Record<K, unknown>> =>
  Object.fromEntries(
    keys.filter((k) => (source as Fields)[k] !== undefined).map((k) => [k, (source as Fields)[k]]),
  ) as Partial<Record<K, unknown>>;

@Injectable()
export class CustomersService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: PartyAccess,
    private readonly reader: CustomerReader,
    private readonly writer: PartyWriter,
    private readonly relations: RelationsService,
    private readonly fields: CustomFieldsService,
    private readonly tags: TagsService,
    private readonly lookups: LookupsService,
    private readonly search: SearchService,
    private readonly timeline: TimelineRecorder,
    private readonly preferences: PreferencesService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  // ── Lectura ──────────────────────────────────────────────────
  query(query: CustomerQuery): Promise<CustomerPage> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const { conditions, definitions } = await this.conditions(tx, ctx, query);
      const pagination = keyset(customerSort(query.sort), query.cursor, query.limit);
      const rows = await tx.party.findMany({
        where: { AND: [...conditions, ...(pagination.where ? [pagination.where] : [])] },
        orderBy: pagination.orderBy as Prisma.PartyOrderByWithRelationInput[],
        take: pagination.take,
        include: ROW_INCLUDE,
      });
      const page = pagination.page(rows);
      const { items, refs } = await this.reader.rows(tx, ctx, page.items, definitions);
      const total = query.cursor
        ? null
        : await tx.party.count({ where: { AND: conditions }, take: COUNT_LIMIT + 1 });
      return {
        items,
        refs,
        nextCursor: page.nextCursor,
        total: total === null ? null : Math.min(total, COUNT_LIMIT),
        totalCapped: total !== null && total > COUNT_LIMIT,
      };
    });
  }

  /** Agrupación de la tabla: cantidad por valor, con los mismos filtros que el listado. */
  groups(query: CustomerGroupQuery): Promise<GroupsDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const { conditions } = await this.conditions(tx, ctx, query);
      return groupCount(
        (args) => tx.party.groupBy(args as never) as never,
        query.groupBy,
        { AND: conditions },
        (ids) => this.lookups.memberRefs(tx, ids),
      );
    });
  }

  private async conditions(
    tx: Tx,
    ctx: AccessContext,
    query: Pick<CustomerQuery, 'kind' | 'filters' | 'q'>,
  ) {
    const definitions = await this.fields.definitions(tx, PARTY_FIELD_ENTITIES);
    const sees = this.reader.seesSensitive(ctx);
    const conditions: Prisma.PartyWhereInput[] = [
      this.access.where(ctx),
      { deletedAt: null, ...(query.kind ? { kind: query.kind } : {}) },
      ...customerWhere(query.filters, {
        memberId: ctx.memberId,
        now: this.clock.now(),
        timezone: (await this.preferences.effective(tx, ctx.memberId)).timezone,
        fields: definitions.filter((d) => !d.archived && (sees || !d.isSensitive)),
      }),
    ];
    if (query.q) {
      const ids = await this.search.ids(tx, ctx, 'party', 'customers.view', query.q, SEARCH_LIMIT);
      conditions.push({ id: { in: ids } });
    }
    return { conditions, definitions };
  }

  get(id: string): Promise<CustomerDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.access.load(tx, ctx, id);
      return this.reader.detail(tx, ctx, id);
    });
  }

  /** Auditoría del registro. Los campos sensibles se enmascaran (D26). */
  history(id: string, cursor: string | undefined, limit: number) {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const { party } = await this.access.load(tx, ctx, id);
      const page = keyset([{ field: 'occurredAt', dir: 'desc', date: true }], cursor, limit);
      const rows = await tx.auditLog.findMany({
        where: {
          AND: [
            { entityType: 'party', entityId: id },
            (page.where ?? {}) as Prisma.AuditLogWhereInput,
          ],
        },
        orderBy: page.orderBy as Prisma.AuditLogOrderByWithRelationInput[],
        take: page.take,
      });
      const { items, nextCursor } = page.page(rows);
      const members = await this.lookups.memberRefs(
        tx,
        items.filter((r) => r.actorType === MEMBER_ACTOR).map((r) => r.actorId),
      );
      const hidden = new Set(
        this.reader.seesSensitive(ctx)
          ? []
          : (await this.fields.definitions(tx, party.kind))
              .filter((d) => d.isSensitive)
              .map((d) => `customFields.${d.key}`),
      );
      return {
        items: items.map((r): HistoryEntry => ({
          id: r.id,
          occurredAt: r.occurredAt.toISOString(),
          action: r.action,
          actorType: r.actorType,
          actor: members.get(r.actorId ?? '') ?? null,
          changes: Object.fromEntries(
            Object.entries((r.changes ?? {}) as Fields).map(([k, v]) => [
              k,
              hidden.has(k) ? { masked: true } : v,
            ]),
          ),
        })),
        nextCursor,
      };
    });
  }

  // ── Creación y edición ───────────────────────────────────────
  create(input: CreateCustomer): Promise<CustomerDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const id = await this.createIn(tx, ctx, input);
      return this.reader.detail(tx, ctx, id);
    });
  }

  /** Crea el registro dentro de una transacción ajena (p. ej. la conversión de un lead). */
  async createIn(
    tx: Tx,
    ctx: AccessContext,
    input: CreateCustomer,
    extra: { sourceLeadId?: string } = {},
  ): Promise<string> {
    const id = newId();
    const ownerId = input.ownerId ?? ctx.memberId;
    if (ownerId !== ctx.memberId && !this.access.has(ctx, 'customers.assign')) {
      throw new AppError(ErrorCode.forbidden);
    }
    await this.writer.assertAssignees(tx, { ownerId, teamId: input.teamId });
    await this.writer.assertListValues(tx, input);
    const customFields = await this.fields.apply(
      tx,
      await this.fields.definitions(tx, input.kind),
      {},
      input.customFields,
      { creating: true, seesSensitive: this.reader.seesSensitive(ctx) },
    );
    const organizationId = currentOrganizationId();
    const displayName = input.kind === 'company' ? input.name : personName(input);
    await tx.party.create({
      data: {
        ...(pick(input, PARTY_FIELDS) as object),
        id,
        organizationId,
        kind: input.kind,
        ...nameColumns(displayName, input.kind),
        customerSince: this.customerSince(null, input.relationshipStatus, input.customerSince),
        ownerId,
        teamId: input.teamId ?? null,
        customFields: customFields as Prisma.InputJsonObject,
        sourceLeadId: extra.sourceLeadId ?? null,
        createdBy: ctx.memberId,
        updatedBy: ctx.memberId,
      },
    });
    if (input.kind === 'company') {
      const structureType = input.structureType ?? 'company';
      await tx.company.create({
        data: {
          partyId: id,
          organizationId,
          legalName: input.legalName ?? null,
          taxIdType: input.taxIdType ?? null,
          sizeId: input.sizeId ?? null,
          structureType,
          ...(await this.writer.companyColumns(tx, id, {
            taxId: input.taxId ?? null,
            domain: input.domain ?? null,
            website: input.website ?? null,
            structureType,
          })),
        },
      });
      if (input.parentCompanyId) {
        await this.access.load(tx, ctx, input.parentCompanyId);
        await this.writer.assertParent(tx, id, input.parentCompanyId);
        await tx.company.update({
          where: { partyId: id },
          data: { parentCompanyId: input.parentCompanyId },
        });
      }
    } else {
      await tx.person.create({
        data: {
          partyId: id,
          organizationId,
          firstName: input.firstName,
          lastName: input.lastName ?? null,
          jobTitle: input.jobTitle ?? null,
          socialProfiles: input.socialProfiles ?? {},
        },
      });
    }
    if (input.contactPoints) {
      await this.writer.setContactPoints(tx, id, input.contactPoints, { fresh: true });
    }
    if (input.addresses) await this.writer.setAddresses(tx, id, input.addresses, { fresh: true });
    if (input.tagIds?.length) await this.tags.assign(tx, [id], input.tagIds, []);

    await this.audit.record(tx, {
      category: 'data',
      action: 'party.created',
      entityType: 'party',
      entityId: id,
      changes: diff<Fields>({}, { kind: input.kind, displayName, ownerId }),
    });
    await this.timeline.add(tx, { type: 'created', partyIds: [id] });
    await this.emit(tx, DomainEventType.partyCreated, id, { kind: input.kind });
    if (input.link) await this.relations.link(tx, ctx, id, input.link);
    return id;
  }

  update(id: string, { version, ...input }: UpdateCustomer): Promise<CustomerDto> {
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
    input: Omit<UpdateCustomer, 'version'>,
    version?: number,
  ): Promise<void> {
    const { party } = await this.access.load(tx, ctx, id, 'customers.edit', { lock: true });
    if (version !== undefined && party.version !== version) {
      throw new AppError(ErrorCode.versionConflict);
    }
    await this.writer.assertListValues(tx, input, party as Fields);
    const partyChanges: Fields = pick(input, PARTY_FIELDS);
    const before: Fields = { ...party, customerSince: dateOnly(party.customerSince) };
    const after: Fields = { ...partyChanges };

    if (input.customerSince !== undefined || input.relationshipStatus) {
      const since = this.customerSince(
        party.customerSince,
        input.relationshipStatus,
        input.customerSince,
      );
      partyChanges.customerSince = since;
      after.customerSince = dateOnly(since);
    }

    let displayName = party.displayName;
    if (party.kind === 'company') {
      if (PERSON_FIELDS.some((f) => input[f] !== undefined)) throw invalid('kind', 'invalid');
      const current = await tx.company.findFirstOrThrow({ where: { partyId: id } });
      const changes = pick(input, COMPANY_FIELDS) as Partial<UpdateCustomer>;
      displayName = input.name ?? displayName;
      if (Object.keys(changes).length > 0) {
        await this.writer.assertListValues(tx, { sizeId: changes.sizeId }, current);
        if (changes.parentCompanyId && changes.parentCompanyId !== current.parentCompanyId) {
          await this.access.load(tx, ctx, changes.parentCompanyId);
          await this.writer.assertParent(tx, id, changes.parentCompanyId);
        }
        const next = { ...current, ...changes };
        const derived = await this.writer.companyColumns(tx, id, next);
        await tx.company.update({
          where: { partyId: id },
          data: {
            ...(changes as Prisma.CompanyUncheckedUpdateInput),
            ...derived,
          },
        });
        Object.assign(before, current);
        Object.assign(after, changes);
        for (const key of ['domain', 'website'] as const) {
          if (key in changes) after[key] = derived[key];
        }
      }
    } else {
      if (input.name !== undefined || COMPANY_FIELDS.some((f) => input[f] !== undefined)) {
        throw invalid('kind', 'invalid');
      }
      const current = await tx.person.findFirstOrThrow({ where: { partyId: id } });
      const changes = pick(input, PERSON_FIELDS) as Partial<UpdateCustomer>;
      if (Object.keys(changes).length > 0) {
        const saved = await tx.person.update({
          where: { partyId: id },
          data: changes as Prisma.PersonUncheckedUpdateInput,
        });
        displayName = personName(saved);
        Object.assign(before, current);
        Object.assign(after, pick(changes, ['jobTitle', 'socialProfiles']));
      }
    }
    if (displayName !== party.displayName) {
      Object.assign(partyChanges, nameColumns(displayName, party.kind));
      after.displayName = displayName;
    }

    if (input.customFields) {
      const current = party.customFields as Fields;
      const next = await this.fields.apply(
        tx,
        await this.fields.definitions(tx, party.kind),
        current,
        input.customFields,
        { creating: false, seesSensitive: this.reader.seesSensitive(ctx) },
      );
      partyChanges.customFields = next;
      for (const key of Object.keys(input.customFields)) {
        before[`customFields.${key}`] = current[key] ?? null;
        after[`customFields.${key}`] = next[key] ?? null;
      }
    }
    const collections = await this.updateCollections(tx, id, input);
    Object.assign(before, collections.before);
    Object.assign(after, collections.after);

    const changes = diff<Fields>(before, after);
    if (Object.keys(changes).length === 0) return;
    await tx.party.update({
      where: { id },
      data: {
        ...(partyChanges as Prisma.PartyUncheckedUpdateInput),
        updatedBy: ctx.memberId,
        version: { increment: 1 },
      },
    });
    await this.audit.record(tx, {
      category: 'data',
      action: 'party.updated',
      entityType: 'party',
      entityId: id,
      changes,
    });
    if (changes.relationshipStatus) await this.statusEntry(tx, id, changes.relationshipStatus);
    const keyChanges = Object.keys(changes).filter((k) => KEY_FIELDS.has(k));
    if (keyChanges.length > 0) {
      await this.timeline.add(tx, {
        type: 'updated_key_fields',
        partyIds: [id],
        payload: { fields: keyChanges },
      });
    }
    await this.emit(tx, DomainEventType.partyUpdated, id, { fields: Object.keys(changes) });
  }

  // ── Responsable, papelera y acciones masivas ─────────────────
  transfer(id: string, input: TransferCustomer): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.writer.assertAssignees(tx, input);
      await this.assign(tx, ctx, id, input);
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

  /** Cada registro se evalúa por separado: los que no se pueden cambiar no detienen al resto. */
  bulk({ ids, action }: BulkCustomers): Promise<BulkResult> {
    const ctx = this.access.current();
    return this.tenantDb.run(
      async (tx) => {
        if (action.type === 'assign') await this.writer.assertAssignees(tx, action);
        const result: BulkResult = { done: [], failed: [] };
        // Orden estable: dos acciones simultáneas no se bloquean entre sí.
        for (const id of [...ids].sort()) {
          try {
            if (action.type === 'assign') await this.assign(tx, ctx, id, action);
            else if (action.type === 'delete') await this.trash(tx, ctx, id);
            else if (action.type === 'restore') await this.untrash(tx, ctx, id);
            else if (action.type === 'status') {
              await this.setStatus(tx, ctx, id, action.relationshipStatus);
            } else await this.setTags(tx, ctx, id, action.add, action.remove);
            result.done.push(id);
          } catch (error) {
            if (!(error instanceof AppError)) throw error;
            result.failed.push({ id, code: error.code });
          }
        }
        return result;
      },
      { timeoutMs: 60_000 },
    );
  }

  async assign(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    { ownerId, teamId }: TransferCustomer,
  ): Promise<void> {
    const { party } = await this.access.load(tx, ctx, id, 'customers.assign', { lock: true });
    const changes = diff<Fields>(party, {
      ...(ownerId === undefined ? {} : { ownerId }),
      ...(teamId === undefined ? {} : { teamId }),
    });
    if (Object.keys(changes).length === 0) return;
    await tx.party.update({
      where: { id },
      data: { ownerId, teamId, updatedBy: ctx.memberId, version: { increment: 1 } },
    });
    await this.audit.record(tx, {
      category: 'assignment',
      action: 'party.transferred',
      entityType: 'party',
      entityId: id,
      changes,
    });
    if (changes.ownerId) {
      const names = await this.lookups.memberRefs(tx, [party.ownerId, ownerId]);
      await this.timeline.add(tx, {
        type: 'owner_changed',
        partyIds: [id],
        payload: {
          from: names.get(party.ownerId)?.name ?? null,
          to: names.get(ownerId ?? '')?.name ?? null,
        },
      });
    }
    await this.emit(tx, DomainEventType.partyOwnerChanged, id, changes);
  }

  async trash(tx: Tx, ctx: AccessContext, id: string): Promise<void> {
    const { party } = await this.access.load(tx, ctx, id, 'customers.delete', { lock: true });
    // E9: no se elimina un cliente con servicios vigentes (docs/modelo-datos.md §5).
    const live = await tx.contractedService.count({
      where: { partyId: id, deletedAt: null, status: { in: ['active', 'expiring', 'expired'] } },
    });
    if (live > 0) {
      throw new AppError(ErrorCode.conflict, undefined, [
        { path: 'services', code: 'has_live_services' },
      ]);
    }
    const now = this.clock.now();
    await tx.party.update({
      where: { id },
      data: { deletedAt: now, deletedBy: ctx.memberId, version: { increment: 1 } },
    });
    // Sus oportunidades van a la papelera con él, con la misma fecha: así vuelven juntas.
    await tx.opportunity.updateMany({
      where: { partyId: id, deletedAt: null },
      data: { deletedAt: now, deletedBy: ctx.memberId, version: { increment: 1 } },
    });
    // Libera la identificación fiscal para que pueda volver a cargarse.
    await tx.company.updateMany({ where: { partyId: id }, data: { taxIdUnique: false } });
    await this.lifecycle(tx, party, 'deleted', DomainEventType.partyDeleted);
  }

  private async untrash(tx: Tx, ctx: AccessContext, id: string): Promise<void> {
    const { party } = await this.access.load(tx, ctx, id, 'customers.delete', {
      lock: true,
      deleted: true,
    });
    // Un registro absorbido vuelve sólo al deshacer la fusión.
    if (party.mergedIntoId) throw new AppError(ErrorCode.notFound);
    if (party.kind === 'company') {
      const company = await tx.company.findFirstOrThrow({ where: { partyId: id } });
      const { taxIdUnique } = await this.writer.companyColumns(tx, id, company);
      await tx.company.update({ where: { partyId: id }, data: { taxIdUnique } });
    }
    await tx.party.update({
      where: { id },
      data: { deletedAt: null, deletedBy: null, version: { increment: 1 } },
    });
    if (party.deletedAt) {
      await tx.opportunity.updateMany({
        where: { partyId: id, deletedAt: party.deletedAt },
        data: { deletedAt: null, deletedBy: null, version: { increment: 1 } },
      });
    }
    await this.lifecycle(tx, party, 'restored', DomainEventType.partyRestored);
  }

  /** También lo usa la conversión de leads. */
  async setStatus(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    relationshipStatus: Party['relationshipStatus'],
  ): Promise<void> {
    const { party } = await this.access.load(tx, ctx, id, 'customers.edit', { lock: true });
    await this.applyStatus(tx, party, relationshipStatus, ctx.memberId);
  }

  /**
   * E9: la regla `cliente` / `ex cliente` la aplica el sistema, sin permiso de quien desencadenó el
   * cambio. Queda auditada igual que un cambio manual.
   */
  async setStatusBySystem(
    tx: Tx,
    id: string,
    relationshipStatus: Party['relationshipStatus'],
    reason: string,
  ): Promise<boolean> {
    await tx.$queryRaw`SELECT id FROM party WHERE id = ${id}::uuid FOR UPDATE`;
    const party = await tx.party.findFirst({ where: { id, deletedAt: null } });
    if (!party) return false;
    return this.applyStatus(tx, party, relationshipStatus, null, reason);
  }

  private async applyStatus(
    tx: Tx,
    party: Party,
    relationshipStatus: Party['relationshipStatus'],
    memberId: string | null,
    reason?: string,
  ): Promise<boolean> {
    const id = party.id;
    const changes = diff<Fields>(party, { relationshipStatus });
    if (!changes.relationshipStatus) return false;
    await tx.party.update({
      where: { id },
      data: {
        relationshipStatus,
        customerSince: this.customerSince(party.customerSince, relationshipStatus),
        ...(memberId ? { updatedBy: memberId } : {}),
        version: { increment: 1 },
      },
    });
    await this.audit.record(tx, {
      category: 'data',
      action: 'party.updated',
      entityType: 'party',
      entityId: id,
      changes,
      ...(reason ? { context: { rule: reason } } : {}),
    });
    await this.statusEntry(tx, id, changes.relationshipStatus);
    await this.emit(tx, DomainEventType.partyUpdated, id, { fields: ['relationshipStatus'] });
    return true;
  }

  private async setTags(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    add: string[],
    remove: string[],
  ): Promise<void> {
    await this.access.load(tx, ctx, id, 'customers.edit', { lock: true });
    const before = await this.tagIds(tx, id);
    await this.tags.assign(tx, [id], add, remove);
    const changes = diff<Fields>({ tagIds: before }, { tagIds: await this.tagIds(tx, id) });
    if (Object.keys(changes).length === 0) return;
    await this.audit.record(tx, {
      category: 'data',
      action: 'party.updated',
      entityType: 'party',
      entityId: id,
      changes,
    });
    await this.emit(tx, DomainEventType.partyUpdated, id, { fields: ['tagIds'] });
  }

  // ── Internos ─────────────────────────────────────────────────
  private async updateCollections(tx: Tx, id: string, input: Omit<UpdateCustomer, 'version'>) {
    const before: Fields = {};
    const after: Fields = {};
    const contacts = async () =>
      (
        await tx.contactPoint.findMany({
          where: { partyId: id },
          orderBy: { sort: 'asc' },
          select: { type: true, label: true, value: true, isPrimary: true },
        })
      ).map((c) => ({ ...c }));
    const addresses = async () =>
      (await tx.address.findMany({ where: { partyId: id }, orderBy: { sort: 'asc' } })).map(
        ({ id: _id, organizationId: _org, partyId: _party, sort: _sort, ...rest }) => rest,
      );
    if (input.contactPoints) {
      before.contactPoints = await contacts();
      await this.writer.setContactPoints(tx, id, input.contactPoints);
      after.contactPoints = await contacts();
    }
    if (input.addresses) {
      before.addresses = await addresses();
      await this.writer.setAddresses(tx, id, input.addresses);
      after.addresses = await addresses();
    }
    if (input.tagIds) {
      const current = await this.tagIds(tx, id);
      const { tagIds } = input;
      await this.tags.assign(
        tx,
        [id],
        tagIds.filter((t) => !current.includes(t)),
        current.filter((t) => !tagIds.includes(t)),
      );
      before.tagIds = current;
      after.tagIds = await this.tagIds(tx, id);
    }
    return { before, after };
  }

  private async tagIds(tx: Tx, partyId: string): Promise<string[]> {
    const rows = await tx.tagAssignment.findMany({ where: { partyId }, orderBy: { tagId: 'asc' } });
    return rows.map((t) => t.tagId);
  }

  /** "Cliente desde": la fecha indicada o, al pasar a cliente por primera vez, hoy. */
  private customerSince(
    current: Date | null,
    status: string | undefined,
    given?: string | null,
  ): Date | null {
    if (given !== undefined) return given === null ? null : new Date(`${given}T00:00:00Z`);
    if (status === 'customer' && !current) {
      return new Date(`${this.clock.now().toISOString().slice(0, 10)}T00:00:00Z`);
    }
    return current;
  }

  private statusEntry(tx: Tx, id: string, change: unknown): Promise<void> {
    return this.timeline.add(tx, {
      type: 'status_changed',
      partyIds: [id],
      payload: change as Prisma.InputJsonObject,
    });
  }

  private async lifecycle(
    tx: Tx,
    party: Party,
    type: 'deleted' | 'restored',
    event: DomainEventType,
  ): Promise<void> {
    await this.audit.record(tx, {
      category: 'data',
      action: `party.${type}`,
      entityType: 'party',
      entityId: party.id,
      context: { name: party.displayName },
    });
    await this.timeline.add(tx, { type, partyIds: [party.id] });
    await this.emit(tx, event, party.id, {});
  }

  private async emit(
    tx: Tx,
    eventType: DomainEventType,
    entityId: string,
    payload: Prisma.InputJsonObject,
  ): Promise<void> {
    await this.outbox.record(tx, { eventType, entityType: 'party', entityId, payload });
  }
}
