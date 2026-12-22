import { Injectable } from '@nestjs/common';
import {
  ErrorCode,
  type ContactPointInput,
  type AddressInput,
  type ImportEntity,
  type ImportMatchKey,
  type UpdateCustomer,
  type UpdateLead,
  type UpdateOpportunity,
} from '@crm/contracts';
import { Prisma } from '@crm/db';
import {
  isUuid,
  matchKey,
  newId,
  normalizeEmail,
  normalizeTaxId,
  normalizeText,
} from '@crm/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { AppError } from '../../core/errors/app-error';
import type { AccessContext } from '../access/access.service';
import { ActivitiesService } from '../activities/activities.service';
import { ActivityAccess } from '../activities/activity-access';
import { CustomersService } from '../customers/customers.service';
import { PartyAccess } from '../customers/party-access';
import { normalizeContact } from '../customers/party-writer';
import { LeadAccess } from '../leads/lead-access';
import { LeadsService } from '../leads/leads.service';
import { OpportunitiesService } from '../sales/opportunities.service';
import { OpportunityAccess } from '../sales/opportunity-access';
import { activityTime, toRichText, type CreateInput, type RowData } from './import-rows';

/** Sistema de las referencias externas que escribe la importación. */
const SYSTEM = 'external:import';
export type RecordType = 'party' | 'lead' | 'opportunity' | 'activity';
export const RECORD_TYPE: Record<ImportEntity, RecordType> = {
  companies: 'party',
  people: 'party',
  leads: 'lead',
  opportunities: 'opportunity',
  activities: 'activity',
};
export type RefKind = 'company' | 'customer' | 'lead' | 'opportunity';

export const invalidRow = (path: string, code: string) =>
  new AppError(ErrorCode.validationFailed, undefined, [{ path, code }]);

/** Búsqueda y escritura de los registros de una importación, con los servicios de cada módulo. */
@Injectable()
export class ImportRecords {
  constructor(
    private readonly customers: CustomersService,
    private readonly parties: PartyAccess,
    private readonly leads: LeadsService,
    private readonly leadAccess: LeadAccess,
    private readonly opportunities: OpportunitiesService,
    private readonly opportunityAccess: OpportunityAccess,
    private readonly activities: ActivitiesService,
    private readonly activityAccess: ActivityAccess,
  ) {}

  // ── Búsqueda ─────────────────────────────────────────────────
  /** Registros existentes por dato de coincidencia. Incluye los que quien importa no ve (D25). */
  async matches(
    tx: Tx,
    entity: ImportEntity,
    by: ImportMatchKey,
    values: string[],
  ): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    const add = (key: string | null, id: string | null) => {
      if (!key || !id) return;
      const found = out.get(key) ?? [];
      if (!found.includes(id)) out.set(key, [...found, id]);
    };
    if (values.length === 0) return out;
    const type = RECORD_TYPE[entity];
    const kind = entity === 'companies' ? 'company' : 'person';
    if (by === 'externalId') {
      for (const [key, id] of await this.external(tx, type, values)) add(key, id);
    } else if (by === 'id') {
      for (const v of values.filter(isUuid)) add(v, v);
    } else if (by === 'email') {
      const rows = await tx.contactPoint.findMany({
        where: {
          type: 'email',
          normalizedValue: { in: values },
          ...(type === 'lead' ? { leadId: { not: null } } : { party: { kind } }),
        },
        select: { normalizedValue: true, partyId: true, leadId: true },
      });
      for (const r of rows) add(r.normalizedValue, type === 'lead' ? r.leadId : r.partyId);
    } else {
      const column = by === 'taxId' ? 'taxIdKey' : 'domain';
      const rows = await tx.company.findMany({
        where: { [column]: { in: values } },
        select: { partyId: true, taxIdKey: true, domain: true },
      });
      for (const r of rows) add(r[column], r.partyId);
    }
    const alive = await this.alive(tx, entity, [...new Set([...out.values()].flat())]);
    for (const [key, ids] of out) {
      const kept = ids.filter((id) => alive.has(id));
      if (kept.length > 0) out.set(key, kept);
      else out.delete(key);
    }
    return out;
  }

  /** De los indicados, los que quien importa puede editar. */
  async editable(
    tx: Tx,
    ctx: AccessContext,
    entity: ImportEntity,
    ids: string[],
  ): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const id = { in: ids };
    const select = { id: true } as const;
    const rows = await (() => {
      switch (RECORD_TYPE[entity]) {
        case 'party':
          return tx.party.findMany({
            where: { AND: [this.parties.where(ctx, 'customers.edit'), { id }] },
            select,
          });
        case 'lead':
          return tx.lead.findMany({
            where: {
              AND: [
                this.leadAccess.where(ctx, 'leads.edit'),
                { id, status: { category: { not: 'converted' } } },
              ],
            },
            select,
          });
        case 'opportunity':
          return tx.opportunity.findMany({
            where: {
              AND: [
                this.opportunityAccess.where(ctx, 'opportunities.edit'),
                { id, status: 'open' },
              ],
            },
            select,
          });
        case 'activity':
          // El permiso de editar se comprueba al guardar cada una.
          return tx.activity.findMany({
            where: { AND: [this.activityAccess.where(ctx), { id }] },
            select,
          });
      }
    })();
    return new Set(rows.map((r) => r.id));
  }

  private async alive(tx: Tx, entity: ImportEntity, ids: string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const where = { id: { in: ids }, deletedAt: null };
    const select = { id: true } as const;
    const rows = await (() => {
      switch (RECORD_TYPE[entity]) {
        case 'party':
          return tx.party.findMany({
            where: { ...where, kind: entity === 'companies' ? 'company' : 'person' },
            select,
          });
        case 'lead':
          return tx.lead.findMany({ where, select });
        case 'opportunity':
          return tx.opportunity.findMany({ where, select });
        case 'activity':
          return tx.activity.findMany({ where, select });
      }
    })();
    return new Set(rows.map((r) => r.id));
  }

  private async external(
    tx: Tx,
    entityType: RecordType,
    values: string[],
  ): Promise<[string, string][]> {
    const rows = await tx.externalReference.findMany({
      where: { system: SYSTEM, entityType, externalId: { in: values } },
      select: { externalId: true, entityId: true },
    });
    return rows.map((r) => [r.externalId, r.entityId]);
  }

  /**
   * Registros que una celda menciona: por ID del CRM, correo, ID externo, identificación fiscal o
   * nombre, en ese orden. Sólo entre los que quien importa puede ver.
   */
  async resolve(
    tx: Tx,
    ctx: AccessContext,
    kind: RefKind,
    texts: string[],
  ): Promise<Map<string, { id: string } | { error: 'not_found' | 'ambiguous' }>> {
    const wanted = [...new Set(texts)];
    const type: RecordType = kind === 'lead' || kind === 'opportunity' ? kind : 'party';
    const tries: { key: (v: string) => string | null; found: Map<string, Set<string>> }[] = [];
    const attempt = async (
      key: (v: string) => string | null,
      load: (keys: string[]) => Promise<[string | null, string | null][]>,
    ) => {
      const keys = [...new Set(wanted.map(key).filter((k): k is string => Boolean(k)))];
      const found = new Map<string, Set<string>>();
      if (keys.length > 0) {
        for (const [k, id] of await load(keys)) {
          if (k && id) found.set(k, (found.get(k) ?? new Set()).add(id));
        }
      }
      tries.push({ key, found });
    };

    await attempt(
      (v) => (isUuid(v.toLowerCase()) ? v.toLowerCase() : null),
      async (keys) => keys.map((k) => [k, k]),
    );
    if (type !== 'opportunity') {
      await attempt(
        (v) => (v.includes('@') ? normalizeEmail(v) : null),
        async (keys) =>
          (
            await tx.contactPoint.findMany({
              where: { type: 'email', normalizedValue: { in: keys } },
              select: { normalizedValue: true, partyId: true, leadId: true },
            })
          ).map((r) => [r.normalizedValue, type === 'lead' ? r.leadId : r.partyId]),
      );
    }
    await attempt(
      (v) => v.slice(0, 200),
      (keys) => this.external(tx, type, keys),
    );
    if (type === 'party') {
      await attempt(
        (v) => (/\d/.test(v) ? normalizeTaxId(v) : null),
        async (keys) =>
          (
            await tx.company.findMany({
              where: { taxIdKey: { in: keys } },
              select: { taxIdKey: true, partyId: true },
            })
          ).map((r) => [r.taxIdKey, r.partyId]),
      );
      for (const k of kind === 'company'
        ? (['company'] as const)
        : (['company', 'person'] as const))
        await attempt(
          (v) => matchKey(v, k).slice(0, 300) || null,
          async (keys) =>
            (
              await tx.party.findMany({
                where: { kind: k, deletedAt: null, matchKey: { in: keys } },
                select: { id: true, matchKey: true },
              })
            ).map((r) => [r.matchKey, r.id]),
        );
    } else {
      await attempt(
        (v) => normalizeText(v).slice(0, 300) || null,
        async (keys) => {
          const where = { deletedAt: null, nameKey: { in: keys } };
          const select = { id: true, nameKey: true } as const;
          const rows =
            type === 'lead'
              ? await tx.lead.findMany({ where, select })
              : await tx.opportunity.findMany({ where, select });
          return rows.map((r) => [r.nameKey, r.id]);
        },
      );
    }

    const visible = await this.visible(tx, ctx, kind, [
      ...new Set(tries.flatMap((t) => [...t.found.values()].flatMap((s) => [...s]))),
    ]);
    return new Map(
      wanted.map((text): [string, { id: string } | { error: 'not_found' | 'ambiguous' }] => {
        for (const { key, found } of tries) {
          const ids = [...(found.get(key(text) ?? '') ?? [])].filter((id) => visible.has(id));
          if (ids.length === 1) return [text, { id: ids[0] as string }];
          if (ids.length > 1) return [text, { error: 'ambiguous' }];
        }
        return [text, { error: 'not_found' }];
      }),
    );
  }

  private async visible(
    tx: Tx,
    ctx: AccessContext,
    kind: RefKind,
    ids: string[],
  ): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const own = { id: { in: ids }, deletedAt: null };
    const select = { id: true } as const;
    const rows =
      kind === 'lead'
        ? await tx.lead.findMany({ where: { AND: [this.leadAccess.where(ctx), own] }, select })
        : kind === 'opportunity'
          ? await tx.opportunity.findMany({
              where: { AND: [this.opportunityAccess.where(ctx), own] },
              select,
            })
          : await tx.party.findMany({
              where: {
                AND: [
                  this.parties.where(ctx),
                  { ...own, ...(kind === 'company' ? { kind: 'company' as const } : {}) },
                ],
              },
              select,
            });
    return new Set(rows.map((r) => r.id));
  }

  /** De las identificaciones fiscales indicadas, las que ya tiene otra empresa (D32). */
  async takenTaxIds(tx: Tx, keys: string[]): Promise<Map<string, string>> {
    if (keys.length === 0) return new Map();
    const rows = await tx.company.findMany({
      where: { taxIdKey: { in: keys }, taxIdUnique: true },
      select: { taxIdKey: true, partyId: true },
    });
    return new Map(rows.map((r) => [r.taxIdKey as string, r.partyId]));
  }

  // ── Escritura ────────────────────────────────────────────────
  async create(tx: Tx, ctx: AccessContext, { entity, input }: CreateInput): Promise<string> {
    switch (entity) {
      case 'companies':
      case 'people':
        return this.customers.createIn(tx, ctx, input);
      case 'leads':
        return this.leads.createIn(tx, ctx, input);
      case 'opportunities':
        return this.opportunities.createIn(tx, ctx, input);
      case 'activities':
        return this.activities.createIn(tx, ctx, input);
    }
  }

  /** Completa o corrige un registro existente. Los contactos y etiquetas se agregan, no se quitan. */
  async update(
    tx: Tx,
    ctx: AccessContext,
    entity: ImportEntity,
    id: string,
    row: RowData,
    tagId: string | undefined,
    clock: { timezone: string; now: Date },
  ): Promise<void> {
    const { id: _id, ...fields } = row.fields;
    const tagIds = [...row.tagIds, ...(tagId ? [tagId] : [])];
    const move = {
      ...(row.ownerId ? { ownerId: row.ownerId } : {}),
      ...(row.teamId ? { teamId: row.teamId } : {}),
    };
    const moves = Object.keys(move).length > 0;
    switch (entity) {
      case 'companies':
      case 'people': {
        const { city, countryCode, ...rest } = fields;
        const address = { ...row.address, ...only({ city, countryCode }) };
        const input: Fields = { ...rest };
        if (Object.keys(row.customFields).length > 0) input.customFields = row.customFields;
        const contactPoints = await this.contacts(tx, { partyId: id }, row);
        if (contactPoints) input.contactPoints = contactPoints;
        if (Object.keys(address).length > 0) input.addresses = await this.address(tx, id, address);
        if (tagIds.length > 0) input.tagIds = await this.withTags(tx, { partyId: id }, tagIds);
        await this.customers.updateIn(tx, ctx, id, input as Omit<UpdateCustomer, 'version'>);
        if (moves) await this.customers.assign(tx, ctx, id, move);
        return;
      }
      case 'leads': {
        const input: Fields = { ...fields };
        const contactPoints = await this.contacts(tx, { leadId: id }, row);
        if (contactPoints) input.contactPoints = contactPoints;
        if (Object.keys(row.customFields).length > 0) input.customFields = row.customFields;
        if (tagIds.length > 0) input.tagIds = await this.withTags(tx, { leadId: id }, tagIds);
        // Sin fuente en el archivo, se conserva la actual.
        if (input.sourceId === undefined) {
          const lead = await tx.lead.findFirstOrThrow({
            where: { id },
            select: { sourceId: true },
          });
          input.sourceId = lead.sourceId;
        }
        await this.leads.updateIn(tx, ctx, id, input as Omit<UpdateLead, 'version'>);
        if (row.statusId) await this.leads.changeStatus(tx, ctx, id, row.statusId);
        if (moves) await this.leads.assign(tx, ctx, id, move);
        return;
      }
      case 'opportunities': {
        const input: Fields = { ...fields };
        if (typeof input.amount === 'number') input.amount = String(input.amount);
        if (Object.keys(row.customFields).length > 0) input.customFields = row.customFields;
        if (tagIds.length > 0) {
          input.tagIds = await this.withTags(tx, { opportunityId: id }, tagIds);
        }
        if (row.pipelineId) {
          const current = await tx.opportunity.findFirstOrThrow({
            where: { id },
            select: { pipelineId: true },
          });
          if (current.pipelineId !== row.pipelineId)
            throw invalidRow('pipelineId', 'other_pipeline');
        }
        await this.opportunities.updateIn(tx, ctx, id, input as Omit<UpdateOpportunity, 'version'>);
        if (row.stageId) await this.opportunities.toStage(tx, ctx, id, row.stageId);
        if (moves) await this.opportunities.assign(tx, ctx, id, move);
        return;
      }
      case 'activities': {
        const { at, type, status, description, ...rest } = fields;
        const current = await tx.activity.findFirstOrThrow({ where: { id } });
        if (type && type !== current.type) throw invalidRow('type', 'not_allowed');
        // Completar o reabrir tiene sus propias reglas: no se hace desde un archivo.
        if (status && status !== current.status) throw invalidRow('status', 'not_allowed');
        await this.activities.updateIn(tx, ctx, id, {
          ...rest,
          ...activityTime(at, current.status, clock.timezone, clock.now),
          ...(typeof description === 'string' ? { description: toRichText(description) } : {}),
          ...(row.ownerId ? { ownerId: row.ownerId } : {}),
          scope: 'this',
        });
      }
    }
  }

  /** El ID externo queda apuntando a este registro. */
  async remember(tx: Tx, entity: ImportEntity, id: string, externalId: string): Promise<void> {
    const key = {
      organizationId: currentOrganizationId(),
      system: SYSTEM,
      entityType: RECORD_TYPE[entity],
      externalId: externalId.slice(0, 200),
    };
    await tx.externalReference.upsert({
      where: { organizationId_system_entityType_externalId: key },
      create: { id: newId(), ...key, entityId: id },
      update: { entityId: id },
    });
  }

  // ── Deshacer (D21) ───────────────────────────────────────────
  /**
   * Elimina un registro creado por la importación, si nadie lo modificó ni le agregó nada después.
   * La auditoría es la referencia: toda modificación queda registrada con su `request_id`.
   */
  async undo(
    tx: Tx,
    ctx: AccessContext,
    entity: ImportEntity,
    id: string,
    requestId: string,
  ): Promise<'removed' | 'modified' | 'gone'> {
    const type = RECORD_TYPE[entity];
    // Bloqueado desde antes de comprobar: nadie puede modificarlo en el medio.
    const locked = await tx.$queryRaw<{ deleted: boolean }[]>(
      Prisma.sql`SELECT deleted_at IS NOT NULL AS deleted FROM ${Prisma.raw(type)}
                  WHERE id = ${id}::uuid FOR UPDATE`,
    );
    if (!locked[0] || locked[0].deleted) return 'gone';
    const touched = await tx.auditLog.findFirst({
      where: {
        entityType: type,
        entityId: id,
        OR: [{ requestId: null }, { requestId: { not: requestId } }],
      },
      select: { id: true },
    });
    if (touched || (await this.used(tx, type, id))) return 'modified';
    switch (type) {
      case 'party':
        await this.customers.trash(tx, ctx, id);
        break;
      case 'lead':
        await this.leads.trash(tx, ctx, id);
        break;
      case 'opportunity':
        await this.opportunities.trash(tx, ctx, id);
        break;
      case 'activity':
        await this.activities.trash(tx, ctx, id);
        break;
    }
    await tx.externalReference.deleteMany({
      where: { system: SYSTEM, entityType: type, entityId: id },
    });
    return 'removed';
  }

  /** Otros registros cargados después sobre este: eliminarlo los dejaría sin contexto. */
  private async used(tx: Tx, type: RecordType, id: string): Promise<boolean> {
    if (type === 'activity') return false;
    const link = { [`${type}Id`]: id } as { partyId: string };
    const activity = { ...link, activity: { deletedAt: null } };
    if ((await tx.activityLink.count({ where: activity })) > 0) return true;
    if ((await tx.noteLink.count({ where: { ...link, note: { deletedAt: null } } })) > 0)
      return true;
    if ((await tx.fileLink.count({ where: { ...link, file: { deletedAt: null } } })) > 0)
      return true;
    if (type === 'opportunity') {
      return (await tx.proposal.count({ where: { opportunityId: id, deletedAt: null } })) > 0;
    }
    if (type === 'lead') return false;
    return (await tx.opportunity.count({ where: { partyId: id, deletedAt: null } })) > 0;
  }

  // ── Interno ──────────────────────────────────────────────────
  /** Agrega el correo y el teléfono a los actuales; null si ya estaban. */
  private async contacts(
    tx: Tx,
    owner: { partyId: string } | { leadId: string },
    row: RowData,
  ): Promise<ContactPointInput[] | null> {
    const given = [
      ...(row.email ? [{ type: 'email' as const, value: row.email }] : []),
      ...(row.phone ? [{ type: 'phone' as const, value: row.phone }] : []),
    ];
    if (given.length === 0) return null;
    const current = await tx.contactPoint.findMany({ where: owner, orderBy: { sort: 'asc' } });
    const added = given.filter(
      (g) => !current.some((c) => c.normalizedValue === normalizeContact(g.type, g.value)),
    );
    if (added.length === 0) return null;
    return [
      ...current.map(({ id, type, label, value, isPrimary }) => ({
        id,
        type,
        label,
        value,
        isPrimary,
      })),
      ...added.map((a) => ({
        ...a,
        label: 'work' as const,
        // Pasa a ser el principal sólo si no había ninguno de su clase.
        isPrimary: !current.some((c) => (c.type === 'email') === (a.type === 'email')),
      })),
    ];
  }

  private async address(
    tx: Tx,
    partyId: string,
    changes: Record<string, unknown>,
  ): Promise<AddressInput[]> {
    const rows = await tx.address.findMany({ where: { partyId }, orderBy: { sort: 'asc' } });
    const current: AddressInput[] = rows.map((a) => ({
      type: a.type,
      line1: a.line1,
      line2: a.line2,
      city: a.city,
      region: a.region,
      postalCode: a.postalCode,
      countryCode: a.countryCode,
      isPrimary: a.isPrimary,
    }));
    const at = Math.max(
      0,
      current.findIndex((a) => a.isPrimary),
    );
    const base = current[at] ?? ({ type: 'office', isPrimary: true } as AddressInput);
    current[at] = { ...base, ...changes } as AddressInput;
    return current.filter((a) =>
      [a.line1, a.line2, a.city, a.region, a.postalCode, a.countryCode].some(Boolean),
    );
  }

  private async withTags(
    tx: Tx,
    owner: { partyId: string } | { leadId: string } | { opportunityId: string },
    add: string[],
  ): Promise<string[]> {
    const rows = await tx.tagAssignment.findMany({ where: owner, select: { tagId: true } });
    return [...new Set([...rows.map((r) => r.tagId), ...add])];
  }
}

type Fields = Record<string, unknown>;
const only = (o: Fields): Fields =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
