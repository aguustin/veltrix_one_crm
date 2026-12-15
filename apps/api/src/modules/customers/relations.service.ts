import { Injectable } from '@nestjs/common';
import {
  DomainEventType,
  ErrorCode,
  type CompanyStructure,
  type CreateShare,
  type LinkCustomer,
  type RelationshipDto,
  type ShareDto,
  type StructureNode,
  type UpdateRelationship,
} from '@crm/contracts';
import type { PartyRelationship, Prisma } from '@crm/db';
import { newId } from '@crm/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { Outbox } from '../../core/outbox/outbox';
import type { AccessContext } from '../access/access.service';
import { AuditService, diff } from '../audit/audit.service';
import { TimelineRecorder } from '../collaboration/timeline-recorder';
import { LookupsService } from '../customization/lookups.service';
import { dateOnly, mainEmail, mainPhone } from './customer-reader';
import { PartyAccess } from './party-access';
import { invalid, PartyWriter } from './party-writer';

const MAX_STRUCTURE_NODES = 500;
const toDate = (d: string | null | undefined) =>
  d === undefined ? undefined : d === null ? null : new Date(`${d}T00:00:00Z`);

/** Vínculos persona–empresa, estructura de grupos empresariales y registros compartidos. */
@Injectable()
export class RelationsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: PartyAccess,
    private readonly writer: PartyWriter,
    private readonly lookups: LookupsService,
    private readonly timeline: TimelineRecorder,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
  ) {}

  // ── Persona ↔ empresa ────────────────────────────────────────
  list(partyId: string): Promise<{ items: RelationshipDto[] }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const { party } = await this.access.load(tx, ctx, partyId);
      return { items: await this.read(tx, ctx, party.id, party.kind === 'person') };
    });
  }

  add(partyId: string, input: LinkCustomer): Promise<{ items: RelationshipDto[] }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const { party } = await this.access.load(tx, ctx, partyId, 'customers.edit', { lock: true });
      await this.link(tx, ctx, partyId, input);
      return { items: await this.read(tx, ctx, party.id, party.kind === 'person') };
    });
  }

  /**
   * Vincula dos registros. Quien llama ya comprobó que puede editar `partyId`; el otro extremo debe
   * ser visible.
   */
  async link(
    tx: Tx,
    ctx: AccessContext,
    partyId: string,
    { partyId: otherId, ...fields }: LinkCustomer,
  ): Promise<void> {
    const self = await tx.party.findFirstOrThrow({ where: { id: partyId } });
    const { party: other } = await this.access.load(tx, ctx, otherId);
    if (self.kind === other.kind) throw invalid('partyId', 'invalid');
    const [person, company] = self.kind === 'person' ? [self, other] : [other, self];
    const status = fields.status ?? 'current';
    if (status === 'current') {
      const existing = await tx.partyRelationship.count({
        where: { personId: person.id, companyId: company.id, status: 'current' },
      });
      if (existing > 0) {
        throw new AppError(ErrorCode.conflict, undefined, [
          { path: 'partyId', code: 'already_linked' },
        ]);
      }
    }
    // La primera empresa vigente de una persona es su empresa principal.
    const hasCompany = await tx.partyRelationship.count({
      where: { personId: person.id, isPrimaryCompany: true },
    });
    const isPrimaryCompany = status === 'current' && (fields.isPrimaryCompany ?? hasCompany === 0);
    const isPrimaryContact = status === 'current' && (fields.isPrimaryContact ?? false);
    await this.clearPrimary(tx, person.id, company.id, { isPrimaryCompany, isPrimaryContact });
    const id = newId();
    await tx.partyRelationship.create({
      data: {
        id,
        organizationId: currentOrganizationId(),
        personId: person.id,
        companyId: company.id,
        jobTitle: fields.jobTitle ?? null,
        department: fields.department ?? null,
        status,
        isPrimaryCompany,
        isPrimaryContact,
        startDate: toDate(fields.startDate) ?? null,
        endDate: toDate(fields.endDate) ?? null,
        createdBy: ctx.memberId,
        updatedBy: ctx.memberId,
      },
    });
    await this.setRoles(tx, id, fields.roleIds ?? []);
    await this.record(tx, 'party.linked', [person.id, company.id], {
      person: { from: null, to: person.displayName },
      company: { from: null, to: company.displayName },
    });
    await this.timeline.add(tx, {
      type: 'relationship_added',
      partyIds: [person.id, company.id],
      payload: { person: person.displayName, company: company.displayName },
    });
  }

  update(
    partyId: string,
    id: string,
    { version, ...fields }: UpdateRelationship,
  ): Promise<{ items: RelationshipDto[] }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const { party } = await this.access.load(tx, ctx, partyId, 'customers.edit', { lock: true });
      const before = await this.find(tx, partyId, id);
      if (before.version !== version) throw new AppError(ErrorCode.versionConflict);
      const status = fields.status ?? before.status;
      const ended = before.status === 'current' && status === 'former';
      const isPrimaryCompany =
        status === 'current' && (fields.isPrimaryCompany ?? before.isPrimaryCompany);
      const isPrimaryContact =
        status === 'current' && (fields.isPrimaryContact ?? before.isPrimaryContact);
      const start = fields.startDate === undefined ? before.startDate : toDate(fields.startDate);
      const end = fields.endDate === undefined ? before.endDate : toDate(fields.endDate);
      if (start && end && end < start) throw invalid('endDate', 'before_start');
      if (before.status === 'former' && status === 'current') {
        const other = await tx.partyRelationship.count({
          where: {
            personId: before.personId,
            companyId: before.companyId,
            status: 'current',
          },
        });
        if (other > 0) {
          throw new AppError(ErrorCode.conflict, undefined, [
            { path: 'status', code: 'already_linked' },
          ]);
        }
      }
      await this.clearPrimary(
        tx,
        before.personId,
        before.companyId,
        { isPrimaryCompany, isPrimaryContact },
        id,
      );
      const next = {
        jobTitle: fields.jobTitle,
        department: fields.department,
        status,
        isPrimaryCompany,
        isPrimaryContact,
        startDate: start,
        endDate: status === 'current' ? null : end,
      };
      await tx.partyRelationship.update({
        where: { id },
        data: { ...next, updatedBy: ctx.memberId, version: { increment: 1 } },
      });
      if (fields.roleIds) await this.setRoles(tx, id, fields.roleIds);
      const flat = (r: Partial<PartyRelationship>) => ({
        jobTitle: r.jobTitle,
        department: r.department,
        status: r.status,
        isPrimaryCompany: r.isPrimaryCompany,
        isPrimaryContact: r.isPrimaryContact,
        startDate: dateOnly(r.startDate ?? null),
        endDate: dateOnly(r.endDate ?? null),
      });
      const defined = Object.fromEntries(
        Object.entries(flat(next as Partial<PartyRelationship>)).filter(([, v]) => v !== undefined),
      );
      await this.record(tx, 'party.link_updated', [before.personId, before.companyId], {
        ...diff<Record<string, unknown>>(flat(before), defined),
        ...(fields.roleIds ? { roleIds: { from: null, to: fields.roleIds } } : {}),
      });
      if (ended) await this.endedEntry(tx, before);
      return { items: await this.read(tx, ctx, party.id, party.kind === 'person') };
    });
  }

  /** Quita el vínculo cargado por error. Para una relación que terminó se usa `status: former`. */
  remove(partyId: string, id: string): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.access.load(tx, ctx, partyId, 'customers.edit', { lock: true });
      const before = await this.find(tx, partyId, id);
      await tx.partyRelationship.delete({ where: { id } });
      const names = await this.names(tx, before);
      await this.record(tx, 'party.unlinked', [before.personId, before.companyId], {
        person: { from: names.person, to: null },
        company: { from: names.company, to: null },
      });
      if (before.status === 'current') await this.endedEntry(tx, before);
    });
  }

  private async read(
    tx: Tx,
    ctx: AccessContext,
    partyId: string,
    isPerson: boolean,
  ): Promise<RelationshipDto[]> {
    const other = { party: { include: { contactPoints: true } } } as const;
    const rows = await tx.partyRelationship.findMany({
      where: {
        ...(isPerson ? { personId: partyId } : { companyId: partyId }),
        person: { party: { deletedAt: null } },
        company: { party: { deletedAt: null } },
      },
      include: {
        roles: { select: { roleId: true } },
        person: { include: other },
        company: { include: other },
      },
      orderBy: [
        { status: 'asc' },
        isPerson ? { isPrimaryCompany: 'desc' } : { isPrimaryContact: 'desc' },
        { createdAt: 'asc' },
      ],
      take: 500,
    });
    const refs = await this.access.refs(
      tx,
      ctx,
      rows.map((r) => (isPerson ? r.companyId : r.personId)),
    );
    return rows.flatMap((r): RelationshipDto[] => {
      const { party } = isPerson ? r.company : r.person;
      const ref = refs.get(party.id);
      if (!ref) return [];
      return [
        {
          id: r.id,
          party: ref,
          // Nombre y contacto principal son datos de referencia aun fuera de alcance (D25).
          email: mainEmail([...party.contactPoints].sort(primaryFirst)),
          phone: mainPhone([...party.contactPoints].sort(primaryFirst)),
          jobTitle: r.jobTitle,
          department: r.department,
          roleIds: r.roles.map((x) => x.roleId),
          isPrimaryContact: r.isPrimaryContact,
          isPrimaryCompany: r.isPrimaryCompany,
          status: r.status,
          startDate: dateOnly(r.startDate),
          endDate: dateOnly(r.endDate),
          version: r.version,
        },
      ];
    });
  }

  private async find(tx: Tx, partyId: string, id: string): Promise<PartyRelationship> {
    const found = await tx.partyRelationship.findFirst({
      where: { id, OR: [{ personId: partyId }, { companyId: partyId }] },
    });
    if (!found) throw new AppError(ErrorCode.notFound);
    return found;
  }

  /** Antes de marcar un principal se desmarca el anterior (lo exigen los índices únicos). */
  private async clearPrimary(
    tx: Tx,
    personId: string,
    companyId: string,
    flags: { isPrimaryCompany: boolean; isPrimaryContact: boolean },
    exceptId?: string,
  ): Promise<void> {
    if (flags.isPrimaryCompany) {
      await tx.partyRelationship.updateMany({
        where: { personId, isPrimaryCompany: true, id: { not: exceptId } },
        data: { isPrimaryCompany: false },
      });
    }
    if (flags.isPrimaryContact) {
      await tx.partyRelationship.updateMany({
        where: { companyId, isPrimaryContact: true, id: { not: exceptId } },
        data: { isPrimaryContact: false },
      });
    }
  }

  private async setRoles(tx: Tx, relationshipId: string, roleIds: string[]): Promise<void> {
    const ids = [...new Set(roleIds)];
    const current = await tx.partyRelationshipRole.findMany({ where: { relationshipId } });
    const added = ids.filter((id) => !current.some((c) => c.roleId === id));
    const known = await tx.listValue.count({
      where: { id: { in: added }, listKey: 'contact_role', isActive: true },
    });
    if (known !== added.length) throw invalid('roleIds', 'not_found');
    await tx.partyRelationshipRole.deleteMany({
      where: { relationshipId, roleId: { notIn: ids } },
    });
    await tx.partyRelationshipRole.createMany({
      data: added.map((roleId) => ({
        organizationId: currentOrganizationId(),
        relationshipId,
        roleId,
      })),
    });
  }

  private async names(tx: Tx, r: PartyRelationship): Promise<{ person: string; company: string }> {
    const rows = await tx.party.findMany({
      where: { id: { in: [r.personId, r.companyId] } },
      select: { id: true, displayName: true },
    });
    const name = (id: string) => rows.find((p) => p.id === id)?.displayName ?? '';
    return { person: name(r.personId), company: name(r.companyId) };
  }

  private async endedEntry(tx: Tx, r: PartyRelationship): Promise<void> {
    await this.timeline.add(tx, {
      type: 'relationship_ended',
      partyIds: [r.personId, r.companyId],
      payload: await this.names(tx, r),
    });
  }

  /** El cambio figura en el historial de ambos registros. */
  private async record(
    tx: Tx,
    action: string,
    partyIds: string[],
    changes: Prisma.InputJsonObject,
  ): Promise<void> {
    if (Object.keys(changes).length === 0) return;
    for (const entityId of partyIds) {
      await this.audit.record(tx, {
        category: 'data',
        action,
        entityType: 'party',
        entityId,
        changes,
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.partyUpdated,
        entityType: 'party',
        entityId,
        payload: { fields: ['relationships'] },
      });
    }
  }

  // ── Estructura ───────────────────────────────────────────────
  /** Grupo completo al que pertenece la empresa, desde la matriz. */
  structure(partyId: string): Promise<{ items: StructureNode[] }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const { party } = await this.access.load(tx, ctx, partyId);
      if (party.kind !== 'company') throw new AppError(ErrorCode.notFound);
      const rows = await tx.$queryRaw<
        { id: string; parentId: string | null; structureType: CompanyStructure }[]
      >`
        WITH RECURSIVE up AS (
          SELECT c.party_id, c.parent_company_id, 1 AS level
            FROM company c WHERE c.party_id = ${partyId}::uuid
          UNION ALL
          SELECT c.party_id, c.parent_company_id, up.level + 1
            FROM company c JOIN up ON c.party_id = up.parent_company_id
            JOIN party p ON p.id = c.party_id AND p.deleted_at IS NULL
           WHERE up.level < 20
        ), tree AS (
          SELECT party_id, NULL::uuid AS parent_id, 1 AS level
            FROM (SELECT party_id FROM up ORDER BY level DESC LIMIT 1) root
          UNION ALL
          SELECT c.party_id, c.parent_company_id, tree.level + 1
            FROM company c JOIN tree ON c.parent_company_id = tree.party_id
            JOIN party p ON p.id = c.party_id AND p.deleted_at IS NULL
           WHERE tree.level < 20
        )
        SELECT t.party_id AS id, t.parent_id AS "parentId", c.structure_type AS "structureType"
          FROM tree t JOIN company c ON c.party_id = t.party_id
          JOIN party p ON p.id = t.party_id
         ORDER BY t.level, p.name_key LIMIT ${MAX_STRUCTURE_NODES}`;
      const refs = await this.access.refs(
        tx,
        ctx,
        rows.map((r) => r.id),
      );
      return {
        items: rows.flatMap((r) => {
          const ref = refs.get(r.id);
          return ref ? [{ party: ref, structureType: r.structureType, parentId: r.parentId }] : [];
        }),
      };
    });
  }

  // ── Compartidos ──────────────────────────────────────────────
  shares(partyId: string): Promise<{ items: ShareDto[] }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.access.load(tx, ctx, partyId);
      return { items: await this.readShares(tx, partyId) };
    });
  }

  share(partyId: string, input: CreateShare): Promise<{ items: ShareDto[] }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.assertCanShare(tx, ctx, partyId);
      await this.writer.assertAssignees(tx, { ownerId: input.memberId, teamId: input.teamId });
      const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
      if (expiresAt && expiresAt.getTime() <= Date.now()) throw invalid('expiresAt', 'past_date');
      const grantee = { memberId: input.memberId ?? null, teamId: input.teamId ?? null };
      // Volver a compartir con el mismo destinatario reemplaza el acceso anterior.
      await tx.recordShare.deleteMany({ where: { partyId, ...grantee } });
      await tx.recordShare.create({
        data: {
          id: newId(),
          organizationId: currentOrganizationId(),
          partyId,
          ...grantee,
          access: input.access,
          expiresAt,
          grantedBy: ctx.memberId,
        },
      });
      await this.recordShareChange(tx, partyId, 'party.shared', {
        grantee: { from: null, to: grantee.memberId ?? grantee.teamId },
        access: { from: null, to: input.access },
      });
      return { items: await this.readShares(tx, partyId) };
    });
  }

  unshare(partyId: string, shareId: string): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.assertCanShare(tx, ctx, partyId);
      const share = await tx.recordShare.findFirst({ where: { id: shareId, partyId } });
      if (!share) throw new AppError(ErrorCode.notFound);
      await tx.recordShare.delete({ where: { id: shareId } });
      await this.recordShareChange(tx, partyId, 'party.unshared', {
        grantee: { from: share.memberId ?? share.teamId, to: null },
      });
    });
  }

  /** Comparte quien puede asignar el registro, o su responsable. */
  private async assertCanShare(tx: Tx, ctx: AccessContext, partyId: string): Promise<void> {
    const { party, record } = await this.access.load(tx, ctx, partyId);
    const allowed =
      this.access.allows(ctx, 'customers.assign', record) ||
      (party.ownerId === ctx.memberId && this.access.allows(ctx, 'customers.edit', record));
    if (!allowed) throw new AppError(ErrorCode.forbidden);
  }

  private async readShares(tx: Tx, partyId: string): Promise<ShareDto[]> {
    const rows = await tx.recordShare.findMany({
      where: { partyId },
      include: { team: { select: { id: true, name: true } } },
      orderBy: { createdAt: 'asc' },
    });
    const members = await this.lookups.memberRefs(
      tx,
      rows.map((r) => r.memberId),
    );
    return rows.map((r) => ({
      id: r.id,
      member: members.get(r.memberId ?? '') ?? null,
      team: r.team,
      access: r.access,
      expiresAt: r.expiresAt?.toISOString() ?? null,
    }));
  }

  private recordShareChange(
    tx: Tx,
    entityId: string,
    action: string,
    changes: Prisma.InputJsonObject,
  ): Promise<void> {
    return this.audit.record(tx, {
      category: 'permissions',
      action,
      entityType: 'party',
      entityId,
      changes,
    });
  }
}

const primaryFirst = (a: { isPrimary: boolean; sort: number }, b: typeof a) =>
  Number(b.isPrimary) - Number(a.isPrimary) || a.sort - b.sort;
