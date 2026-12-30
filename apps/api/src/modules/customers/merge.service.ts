import { Inject, Injectable } from '@nestjs/common';
import {
  DomainEventType,
  ErrorCode,
  MERGE_FIELDS,
  type CustomerDto,
  type MergeCustomers,
  type MergeRecordDto,
  type PartyKind,
} from '@crm/contracts';
import type { Company, Party, Person, Prisma } from '@crm/db';
import { newId, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { ENV } from '../../core/config/config.module';
import type { Env } from '../../core/config/env';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { Outbox } from '../../core/outbox/outbox';
import { AuditService } from '../audit/audit.service';
import { TimelineRecorder } from '../collaboration/timeline-recorder';
import { CustomFieldsService } from '../customization/custom-fields.service';
import { LookupsService } from '../customization/lookups.service';
import { CustomerReader } from './customer-reader';
import { refreshInteractionDates } from './interaction-dates';
import { PartyAccess } from './party-access';
import { IdentityLinks } from './identity-links';
import { invalid, nameColumns, PartyWriter, personName } from './party-writer';

const DAY_MS = 24 * 60 * 60 * 1000;
type Fields = Record<string, unknown>;

/** Estado de un registro al fusionar. Serializado en `merge_record.snapshot`. */
interface Snapshot {
  party: Party;
  company: Company | null;
  person: Person | null;
}

/** Filas trasladadas, con los valores que tenían, para poder devolverlas. */
interface Moved {
  contactPoints: { id: string; isPrimary: boolean }[];
  addresses: { id: string; isPrimary: boolean }[];
  tags: string[];
  noteLinks: string[];
  fileLinks: string[];
  /** Ausentes en las fusiones anteriores al módulo de actividades. */
  activityLinks?: string[];
  activityParticipants?: string[];
  /** Ausentes en las fusiones anteriores a E5. */
  opportunities?: string[];
  primaryContactOf?: string[];
  opportunityContacts?: string[];
  /** Ausentes en las fusiones anteriores a E6. */
  proposals?: string[];
  proposalContactOf?: string[];
  proposalDecisions?: string[];
  priceListAssignments?: string[];
  /** Ausentes en las fusiones anteriores a E9. */
  services?: string[];
  timeline: string[];
  relationships: { id: string; isPrimaryCompany: boolean; isPrimaryContact: boolean }[];
  children: string[];
  absorbed: string[];
}

interface FieldValues {
  party: Fields;
  company: Fields;
  person: Fields;
  customFields: Fields;
}

const PARTY_FIELDS: readonly string[] = MERGE_FIELDS.common;
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Valor de los campos elegidos, repartido en las tablas donde vive cada uno. */
function collect(fields: readonly string[], source: Snapshot): FieldValues {
  const out: FieldValues = { party: {}, company: {}, person: {}, customFields: {} };
  const custom = (source.party.customFields ?? {}) as Fields;
  for (const field of fields) {
    if (field.startsWith('cf:')) out.customFields[field.slice(3)] = custom[field.slice(3)] ?? null;
    else if (PARTY_FIELDS.includes(field)) out.party[field] = (source.party as Fields)[field];
    else if (field === 'name') {
      Object.assign(out.party, nameColumns(source.party.displayName, source.party.kind));
      if (source.person) {
        out.person.firstName = source.person.firstName;
        out.person.lastName = source.person.lastName;
      }
    } else if (source.company) {
      out.company[field] = (source.company as Fields)[field];
      if (field === 'taxId') out.company.taxIdType = source.company.taxIdType;
    } else if (source.person) out.person[field] = (source.person as Fields)[field];
  }
  return out;
}

/**
 * Fusión de dos registros del mismo tipo y su reversión (D13). Nada se borra: lo trasladado se
 * anota fila por fila y el registro absorbido queda en la papelera con lo que no se trasladó.
 */
@Injectable()
export class MergeService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: PartyAccess,
    private readonly reader: CustomerReader,
    private readonly writer: PartyWriter,
    private readonly fields: CustomFieldsService,
    private readonly lookups: LookupsService,
    private readonly timeline: TimelineRecorder,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    private readonly identityLinks: IdentityLinks,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {}

  merge(input: MergeCustomers): Promise<CustomerDto> {
    const ctx = this.access.current();
    const { survivorId, mergedId } = input;
    return this.tenantDb.run(
      async (tx) => {
        // Siempre en el mismo orden, para no bloquearse con otra fusión simultánea.
        for (const id of [survivorId, mergedId].sort()) {
          await this.access.load(tx, ctx, id, 'customers.merge', { lock: true });
        }
        const survivor = await this.snapshot(tx, survivorId);
        const merged = await this.snapshot(tx, mergedId);
        const { kind } = survivor.party;
        if (merged.party.kind !== kind) throw invalid('mergedId', 'different_kind');
        if (
          survivor.party.version !== input.survivorVersion ||
          merged.party.version !== input.mergedVersion
        ) {
          throw new AppError(ErrorCode.versionConflict);
        }
        const taken = await this.takenFields(tx, kind, input.takeFromMerged, survivor, merged);
        const moved = await this.move(tx, survivorId, mergedId, kind);

        const now = this.clock.now();
        await tx.company.updateMany({ where: { partyId: mergedId }, data: { taxIdUnique: false } });
        await tx.party.update({
          where: { id: mergedId },
          data: {
            deletedAt: now,
            deletedBy: ctx.memberId,
            mergedIntoId: survivorId,
            version: { increment: 1 },
          },
        });
        await this.apply(tx, survivorId, survivor, collect(taken, merged), ctx.memberId);
        await refreshInteractionDates(tx, [survivorId, mergedId]);
        // E17 (§5.10): el vínculo con la identidad global pasa al sobreviviente.
        await this.identityLinks.onPartyMerged(tx, survivorId, mergedId, ctx.memberId);

        const id = newId();
        await tx.mergeRecord.create({
          data: {
            id,
            organizationId: currentOrganizationId(),
            survivorId,
            mergedId,
            mergedName: merged.party.displayName,
            fieldDecisions: { takeFromMerged: taken },
            snapshot: { survivor, merged } as unknown as Prisma.InputJsonObject,
            moved: moved as unknown as Prisma.InputJsonObject,
            mergedBy: ctx.memberId,
            mergedAt: now,
          },
        });
        const [recordAId, recordBId] = [survivorId, mergedId].sort() as [string, string];
        await tx.duplicateCandidate.updateMany({
          where: { recordAId, recordBId },
          data: { status: 'merged', resolvedBy: ctx.memberId, resolvedAt: now },
        });
        await this.record(tx, 'merged', survivor.party, merged.party, {
          mergeId: id,
          takeFromMerged: taken,
        });
        return this.reader.detail(tx, ctx, survivorId);
      },
      { timeoutMs: 60_000 },
    );
  }

  list(): Promise<{ items: MergeRecordDto[] }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.mergeRecord.findMany({
        where: { revertedAt: null, mergedAt: { gt: this.oldestRevertible() } },
        orderBy: { mergedAt: 'desc' },
        take: 100,
      });
      const refs = await this.access.refs(
        tx,
        ctx,
        rows.map((r) => r.survivorId),
      );
      const members = await this.lookups.memberRefs(
        tx,
        rows.map((r) => r.mergedBy),
      );
      return {
        items: rows.flatMap((r) => {
          const survivor = refs.get(r.survivorId);
          if (!survivor || survivor.restricted) return [];
          return [
            {
              id: r.id,
              survivor,
              mergedName: r.mergedName,
              mergedBy: members.get(r.mergedBy ?? '') ?? null,
              mergedAt: r.mergedAt.toISOString(),
              revertibleUntil: new Date(
                r.mergedAt.getTime() + this.env.TRASH_RETENTION_DAYS * DAY_MS,
              ).toISOString(),
            },
          ];
        }),
      };
    });
  }

  /**
   * Deshace una fusión dentro del plazo. Exige poder eliminar el registro además de fusionar: con
   * las plantillas de roles, sólo el administrador (docs/modelo-datos.md §7).
   */
  undo(id: string): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run(
      async (tx) => {
        const record = await tx.mergeRecord.findFirst({
          where: { id, revertedAt: null, mergedAt: { gt: this.oldestRevertible() } },
        });
        if (!record?.snapshot || !record.moved) throw new AppError(ErrorCode.notFound);
        const { survivorId, mergedId } = record;
        await tx.$queryRaw`SELECT id FROM party WHERE id IN (${survivorId}::uuid, ${mergedId}::uuid)
          ORDER BY id FOR UPDATE`;
        await this.access.load(tx, ctx, survivorId, 'customers.merge');
        await this.access.load(tx, ctx, survivorId, 'customers.delete');
        const absorbed = await tx.party.findFirst({
          where: { id: mergedId, mergedIntoId: survivorId },
        });
        // Hay una fusión posterior encima: se deshace primero esa.
        if (!absorbed) throw new AppError(ErrorCode.conflict);

        const before = record.snapshot as unknown as { survivor: Snapshot; merged: Snapshot };
        const { takeFromMerged } = record.fieldDecisions as { takeFromMerged: string[] };
        const current = await this.snapshot(tx, survivorId);
        // Sólo se revierten los campos que nadie volvió a editar después de la fusión.
        const untouched = takeFromMerged.filter((field) =>
          same(collect([field], plain(current)), collect([field], before.merged)),
        );
        const survivorValues = collect(untouched, before.survivor);
        await this.apply(tx, survivorId, current, survivorValues, ctx.memberId);

        await this.moveBack(tx, survivorId, mergedId, record.moved as unknown as Moved);
        await tx.party.update({
          where: { id: mergedId },
          data: {
            deletedAt: null,
            deletedBy: null,
            mergedIntoId: null,
            version: { increment: 1 },
          },
        });
        const company = await tx.company.findFirst({ where: { partyId: mergedId } });
        if (company) {
          const { taxIdUnique } = await this.writer.companyColumns(tx, mergedId, company);
          await tx.company.update({ where: { partyId: mergedId }, data: { taxIdUnique } });
        }
        const now = this.clock.now();
        await tx.mergeRecord.update({
          where: { id },
          data: { revertedAt: now, revertedBy: ctx.memberId },
        });
        const [recordAId, recordBId] = [survivorId, mergedId].sort() as [string, string];
        await tx.duplicateCandidate.updateMany({
          where: { recordAId, recordBId },
          data: { status: 'dismissed', resolvedBy: ctx.memberId, resolvedAt: now },
        });
        await refreshInteractionDates(tx, [survivorId, mergedId]);
        await this.record(tx, 'merge_reverted', current.party, absorbed, { mergeId: id });
      },
      { timeoutMs: 60_000 },
    );
  }

  // ── Campos ───────────────────────────────────────────────────
  private async takenFields(
    tx: Tx,
    kind: PartyKind,
    wanted: string[],
    survivor: Snapshot,
    merged: Snapshot,
  ): Promise<string[]> {
    const ctx = this.access.current();
    const definitions = await this.fields.definitions(tx, kind);
    const sees = this.reader.seesSensitive(ctx);
    const native = new Set<string>([...MERGE_FIELDS.common, ...MERGE_FIELDS[kind]]);
    const taken = new Set<string>();
    for (const field of wanted) {
      const def = definitions.find((d) => `cf:${d.key}` === field);
      if (!native.has(field) && !(def && (sees || !def.isSensitive))) {
        throw invalid('takeFromMerged', 'unknown_field');
      }
      taken.add(field);
    }
    // Lo que no se le muestra a quien fusiona no puede elegirlo: se conserva si el otro no lo tiene.
    const has = (s: Snapshot, key: string) => ((s.party.customFields ?? {}) as Fields)[key];
    for (const { key, archived, isSensitive } of definitions) {
      const hidden = archived || (isSensitive && !sees);
      if (hidden && has(survivor, key) === undefined && has(merged, key) !== undefined) {
        taken.add(`cf:${key}`);
      }
    }
    return [...taken];
  }

  private async apply(
    tx: Tx,
    id: string,
    current: Snapshot,
    values: FieldValues,
    actor: string,
  ): Promise<void> {
    if (Object.keys(values.person).length > 0) {
      const person = await tx.person.update({
        where: { partyId: id },
        data: values.person as Prisma.PersonUncheckedUpdateInput,
      });
      if ('firstName' in values.person) {
        Object.assign(values.party, nameColumns(personName(person), 'person'));
      }
    }
    if (current.company && Object.keys(values.company).length > 0) {
      const next = { ...current.company, ...values.company } as Company;
      const parentId = values.company.parentCompanyId as string | null | undefined;
      if (parentId === id) values.company.parentCompanyId = null;
      else if (parentId) await this.writer.assertParent(tx, id, parentId);
      await tx.company.update({
        where: { partyId: id },
        data: {
          ...(values.company as Prisma.CompanyUncheckedUpdateInput),
          ...(await this.writer.companyColumns(tx, id, next)),
        },
      });
    }
    const customFields = { ...((current.party.customFields ?? {}) as Fields) };
    for (const [key, value] of Object.entries(values.customFields)) {
      if (value === null) delete customFields[key];
      else customFields[key] = value;
    }
    const { customerSince, ...party } = values.party;
    await tx.party.update({
      where: { id },
      data: {
        ...(party as Prisma.PartyUncheckedUpdateInput),
        // Desde una copia guardada llega como texto.
        ...(customerSince === undefined
          ? {}
          : { customerSince: customerSince ? new Date(customerSince as string) : null }),
        customFields: customFields as Prisma.InputJsonObject,
        updatedBy: actor,
        version: { increment: 1 },
      },
    });
  }

  // ── Traslado ─────────────────────────────────────────────────
  private async move(tx: Tx, to: string, from: string, kind: PartyKind): Promise<Moved> {
    const moved: Moved = {
      contactPoints: [],
      addresses: [],
      tags: [],
      noteLinks: [],
      fileLinks: [],
      timeline: [],
      relationships: [],
      children: [],
      absorbed: [],
    };

    const contacts = await tx.contactPoint.findMany({
      where: { partyId: { in: [to, from] } },
      orderBy: { sort: 'asc' },
    });
    const own = contacts.filter((c) => c.partyId === to);
    for (const c of contacts.filter((x) => x.partyId === from)) {
      const sameKind = (o: (typeof own)[number]) => (o.type === 'email') === (c.type === 'email');
      if (own.some((o) => sameKind(o) && o.normalizedValue === c.normalizedValue)) continue;
      const isPrimary = c.isPrimary && !own.some((o) => sameKind(o) && o.isPrimary);
      await tx.contactPoint.update({
        where: { id: c.id },
        data: { partyId: to, isPrimary, sort: own.length },
      });
      own.push({ ...c, isPrimary });
      moved.contactPoints.push({ id: c.id, isPrimary: c.isPrimary });
    }

    const addresses = await tx.address.findMany({
      where: { partyId: { in: [to, from] } },
      orderBy: { sort: 'asc' },
    });
    const place = (a: (typeof addresses)[number]) =>
      [a.line1, a.line2, a.city, a.postalCode, a.countryCode].join('|').toLowerCase();
    const ownAddresses = addresses.filter((a) => a.partyId === to);
    for (const a of addresses.filter((x) => x.partyId === from)) {
      if (ownAddresses.some((o) => place(o) === place(a))) continue;
      const isPrimary = a.isPrimary && !ownAddresses.some((o) => o.isPrimary);
      await tx.address.update({
        where: { id: a.id },
        data: { partyId: to, isPrimary, sort: ownAddresses.length },
      });
      ownAddresses.push({ ...a, isPrimary });
      moved.addresses.push({ id: a.id, isPrimary: a.isPrimary });
    }

    const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
    moved.tags = ids(
      await tx.$queryRaw`
      UPDATE tag_assignment t SET party_id = ${to}::uuid WHERE t.party_id = ${from}::uuid
         AND NOT EXISTS (SELECT 1 FROM tag_assignment o
                          WHERE o.party_id = ${to}::uuid AND o.tag_id = t.tag_id)
      RETURNING t.id`,
    );
    moved.noteLinks = ids(
      await tx.$queryRaw`
      UPDATE note_link l SET party_id = ${to}::uuid WHERE l.party_id = ${from}::uuid
         AND NOT EXISTS (SELECT 1 FROM note_link o
                          WHERE o.party_id = ${to}::uuid AND o.note_id = l.note_id)
      RETURNING l.id`,
    );
    moved.fileLinks = ids(
      await tx.$queryRaw`
      UPDATE file_link l SET party_id = ${to}::uuid WHERE l.party_id = ${from}::uuid
         AND NOT EXISTS (SELECT 1 FROM file_link o
                          WHERE o.party_id = ${to}::uuid AND o.file_id = l.file_id)
      RETURNING l.id`,
    );
    moved.activityLinks = ids(
      await tx.$queryRaw`
      UPDATE activity_link l SET party_id = ${to}::uuid WHERE l.party_id = ${from}::uuid
         AND NOT EXISTS (SELECT 1 FROM activity_link o
                          WHERE o.party_id = ${to}::uuid AND o.activity_id = l.activity_id)
      RETURNING l.id`,
    );
    if (kind === 'person') {
      moved.activityParticipants = ids(
        await tx.$queryRaw`
        UPDATE activity_participant p SET person_id = ${to}::uuid WHERE p.person_id = ${from}::uuid
           AND NOT EXISTS (SELECT 1 FROM activity_participant o
                            WHERE o.person_id = ${to}::uuid AND o.activity_id = p.activity_id)
        RETURNING p.id`,
      );
    }
    // Oportunidades: las del cliente absorbido y, si es una persona, donde figura como contacto.
    moved.opportunities = ids(
      await tx.$queryRaw`
      UPDATE opportunity SET party_id = ${to}::uuid WHERE party_id = ${from}::uuid RETURNING id`,
    );
    if (kind === 'person') {
      moved.primaryContactOf = ids(
        await tx.$queryRaw`
        UPDATE opportunity SET primary_contact_id = ${to}::uuid
         WHERE primary_contact_id = ${from}::uuid RETURNING id`,
      );
      moved.opportunityContacts = ids(
        await tx.$queryRaw`
        UPDATE opportunity_contact c SET person_id = ${to}::uuid WHERE c.person_id = ${from}::uuid
           AND NOT EXISTS (SELECT 1 FROM opportunity_contact o
                            WHERE o.person_id = ${to}::uuid AND o.opportunity_id = c.opportunity_id)
        RETURNING c.id`,
      );
    }
    // Propuestas (E6): las del cliente absorbido, su contacto y quien firmó la decisión.
    moved.proposals = ids(
      await tx.$queryRaw`
      UPDATE proposal SET party_id = ${to}::uuid WHERE party_id = ${from}::uuid RETURNING id`,
    );
    if (kind === 'person') {
      moved.proposalContactOf = ids(
        await tx.$queryRaw`
        UPDATE proposal SET contact_person_id = ${to}::uuid
         WHERE contact_person_id = ${from}::uuid RETURNING id`,
      );
      moved.proposalDecisions = ids(
        await tx.$queryRaw`
        UPDATE proposal_decision SET decided_by_person_id = ${to}::uuid
         WHERE decided_by_person_id = ${from}::uuid RETURNING id`,
      );
    }
    // Servicios contratados (E9): pasan al que sigue con sus períodos y renovaciones.
    moved.services = ids(
      await tx.$queryRaw`
      UPDATE contracted_service SET party_id = ${to}::uuid WHERE party_id = ${from}::uuid RETURNING id`,
    );
    // Listas de precios: solo en las monedas en que el que sigue no tiene una propia.
    moved.priceListAssignments = ids(
      await tx.$queryRaw`
      UPDATE price_list_assignment a SET party_id = ${to}::uuid
        FROM price_list l
       WHERE l.id = a.price_list_id AND a.party_id = ${from}::uuid
         AND NOT EXISTS (SELECT 1 FROM price_list_assignment o
                           JOIN price_list ol ON ol.id = o.price_list_id
                          WHERE o.party_id = ${to}::uuid AND ol.currency = l.currency)
      RETURNING a.id`,
    );
    moved.timeline = ids(
      await tx.$queryRaw`
      UPDATE timeline_entry_link l SET party_id = ${to}::uuid WHERE l.party_id = ${from}::uuid
         AND NOT EXISTS (SELECT 1 FROM timeline_entry_link o
                          WHERE o.party_id = ${to}::uuid AND o.entry_id = l.entry_id)
      RETURNING l.entry_id AS id`,
    );

    moved.relationships = await this.moveRelationships(tx, to, from, kind);

    if (kind === 'company') {
      const children = await tx.company.findMany({
        where: { parentCompanyId: from },
        select: { partyId: true },
      });
      for (const { partyId } of children) {
        // Impide ciclos (p. ej. absorber a la matriz de la propia empresa) y excesos de niveles.
        await this.writer.assertParent(tx, partyId, to);
        await tx.company.update({ where: { partyId }, data: { parentCompanyId: to } });
        moved.children.push(partyId);
      }
    }
    // Fusiones anteriores del absorbido: sus referencias siguen llegando al registro vigente.
    const absorbed = await tx.party.findMany({
      where: { mergedIntoId: from },
      select: { id: true },
    });
    moved.absorbed = ids(absorbed);
    await tx.party.updateMany({ where: { mergedIntoId: from }, data: { mergedIntoId: to } });
    return moved;
  }

  private async moveRelationships(
    tx: Tx,
    to: string,
    from: string,
    kind: PartyKind,
  ): Promise<Moved['relationships']> {
    const [mine, other] = (
      kind === 'person' ? ['personId', 'companyId'] : ['companyId', 'personId']
    ) as ['personId' | 'companyId', 'personId' | 'companyId'];
    const flag = kind === 'person' ? 'isPrimaryCompany' : 'isPrimaryContact';
    const own = await tx.partyRelationship.findMany({ where: { [mine]: to } });
    const incoming = await tx.partyRelationship.findMany({ where: { [mine]: from } });
    const moved: Moved['relationships'] = [];
    for (const r of incoming) {
      const repeated = own.some(
        (o) => o[other] === r[other] && o.status === 'current' && r.status === 'current',
      );
      if (repeated) continue;
      const primary = r[flag] && !own.some((o) => o[flag]);
      await tx.partyRelationship.update({
        where: { id: r.id },
        data: { [mine]: to, [flag]: primary, version: { increment: 1 } },
      });
      own.push({ ...r, [flag]: primary });
      moved.push({
        id: r.id,
        isPrimaryCompany: r.isPrimaryCompany,
        isPrimaryContact: r.isPrimaryContact,
      });
    }
    return moved;
  }

  /** Devuelve lo trasladado que siga en el registro vigente (lo borrado después no se recrea). */
  private async moveBack(tx: Tx, survivorId: string, mergedId: string, moved: Moved) {
    const where = (id: string) => ({ id, partyId: survivorId });
    for (const { id, isPrimary } of moved.contactPoints) {
      await tx.contactPoint.updateMany({
        where: where(id),
        data: { partyId: mergedId, isPrimary },
      });
    }
    for (const { id, isPrimary } of moved.addresses) {
      await tx.address.updateMany({ where: where(id), data: { partyId: mergedId, isPrimary } });
    }
    const to = mergedId;
    const from = survivorId;
    await tx.$executeRaw`UPDATE tag_assignment SET party_id = ${to}::uuid
      WHERE party_id = ${from}::uuid AND id = ANY(${moved.tags}::uuid[])`;
    await tx.$executeRaw`UPDATE note_link SET party_id = ${to}::uuid
      WHERE party_id = ${from}::uuid AND id = ANY(${moved.noteLinks}::uuid[])`;
    await tx.$executeRaw`UPDATE file_link SET party_id = ${to}::uuid
      WHERE party_id = ${from}::uuid AND id = ANY(${moved.fileLinks}::uuid[])`;
    await tx.$executeRaw`UPDATE activity_link SET party_id = ${to}::uuid
      WHERE party_id = ${from}::uuid AND id = ANY(${moved.activityLinks ?? []}::uuid[])`;
    await tx.$executeRaw`UPDATE activity_participant SET person_id = ${to}::uuid
      WHERE person_id = ${from}::uuid AND id = ANY(${moved.activityParticipants ?? []}::uuid[])`;
    await tx.$executeRaw`UPDATE timeline_entry_link SET party_id = ${to}::uuid
      WHERE party_id = ${from}::uuid AND entry_id = ANY(${moved.timeline}::uuid[])`;
    await tx.$executeRaw`UPDATE opportunity SET party_id = ${to}::uuid
      WHERE party_id = ${from}::uuid AND id = ANY(${moved.opportunities ?? []}::uuid[])`;
    await tx.$executeRaw`UPDATE opportunity SET primary_contact_id = ${to}::uuid
      WHERE primary_contact_id = ${from}::uuid AND id = ANY(${moved.primaryContactOf ?? []}::uuid[])`;
    await tx.$executeRaw`UPDATE opportunity_contact SET person_id = ${to}::uuid
      WHERE person_id = ${from}::uuid AND id = ANY(${moved.opportunityContacts ?? []}::uuid[])`;
    await tx.$executeRaw`UPDATE proposal SET party_id = ${to}::uuid
      WHERE party_id = ${from}::uuid AND id = ANY(${moved.proposals ?? []}::uuid[])`;
    await tx.$executeRaw`UPDATE proposal SET contact_person_id = ${to}::uuid
      WHERE contact_person_id = ${from}::uuid AND id = ANY(${moved.proposalContactOf ?? []}::uuid[])`;
    await tx.$executeRaw`UPDATE proposal_decision SET decided_by_person_id = ${to}::uuid
      WHERE decided_by_person_id = ${from}::uuid AND id = ANY(${moved.proposalDecisions ?? []}::uuid[])`;
    await tx.$executeRaw`UPDATE price_list_assignment SET party_id = ${to}::uuid
      WHERE party_id = ${from}::uuid AND id = ANY(${moved.priceListAssignments ?? []}::uuid[])`;
    await tx.$executeRaw`UPDATE contracted_service SET party_id = ${to}::uuid
      WHERE party_id = ${from}::uuid AND id = ANY(${moved.services ?? []}::uuid[])`;
    for (const { id, isPrimaryCompany, isPrimaryContact } of moved.relationships) {
      const r = await tx.partyRelationship.findFirst({ where: { id } });
      if (!r) continue;
      const mine = r.personId === from ? 'personId' : r.companyId === from ? 'companyId' : null;
      if (!mine) continue;
      const current = r.status === 'current';
      // El principal del otro extremo puede haberse reasignado: se respeta el estado actual.
      await tx.partyRelationship.update({
        where: { id },
        data: {
          [mine]: to,
          ...(mine === 'personId'
            ? { isPrimaryCompany: current && isPrimaryCompany }
            : { isPrimaryContact: current && isPrimaryContact }),
          version: { increment: 1 },
        },
      });
    }
    await tx.company.updateMany({
      where: { partyId: { in: moved.children }, parentCompanyId: from },
      data: { parentCompanyId: to },
    });
    await tx.party.updateMany({
      where: { id: { in: moved.absorbed }, mergedIntoId: from },
      data: { mergedIntoId: to },
    });
  }

  // ── Internos ─────────────────────────────────────────────────
  private async snapshot(tx: Tx, id: string): Promise<Snapshot> {
    const { company, person, ...party } = await tx.party.findFirstOrThrow({
      where: { id },
      include: { company: true, person: true },
    });
    return { party, company, person };
  }

  private oldestRevertible(): Date {
    return new Date(this.clock.now().getTime() - this.env.TRASH_RETENTION_DAYS * DAY_MS);
  }

  private async record(
    tx: Tx,
    type: 'merged' | 'merge_reverted',
    survivor: Party,
    merged: Party,
    context: Prisma.InputJsonObject,
  ): Promise<void> {
    for (const party of [survivor, merged]) {
      await this.audit.record(tx, {
        category: 'data',
        action: `party.${type}`,
        entityType: 'party',
        entityId: party.id,
        context: { ...context, survivorId: survivor.id, mergedId: merged.id },
      });
      await this.outbox.record(tx, {
        eventType:
          type === 'merged' ? DomainEventType.partyMerged : DomainEventType.partyMergeReverted,
        entityType: 'party',
        entityId: party.id,
        payload: { survivorId: survivor.id, mergedId: merged.id },
      });
    }
    await this.timeline.add(tx, {
      type,
      partyIds: type === 'merged' ? [survivor.id] : [survivor.id, merged.id],
      payload: { name: merged.displayName },
    });
  }
}

/** Misma forma que una copia guardada en JSON, para poder comparar. */
const plain = (s: Snapshot) => JSON.parse(JSON.stringify(s)) as Snapshot;
