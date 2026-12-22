import { Injectable } from '@nestjs/common';
import {
  ErrorCode,
  MAX_COMPANY_DEPTH,
  type AddressInput,
  type ContactPointInput,
  type CompanyStructure,
  type ListKey,
  type PartyKind,
} from '@crm/contracts';
import type { ContactPoint, Prisma } from '@crm/db';
import {
  matchKey,
  newId,
  normalizeDomain,
  normalizeEmail,
  normalizePhone,
  normalizeTaxId,
  normalizeText,
} from '@crm/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { writeBatch } from '../../core/db/write-batch';
import { AppError } from '../../core/errors/app-error';
import { linkColumn, partyRef, type RecordRef } from '../collaboration/record-key';

export const invalid = (path: string, code: string): AppError =>
  new AppError(ErrorCode.validationFailed, undefined, [{ path, code }]);

const LIST_FIELDS: Record<string, ListKey> = {
  industryId: 'industry',
  segmentId: 'segment',
  paymentTermsId: 'payment_terms',
  sizeId: 'company_size',
};

export const nameColumns = (displayName: string, kind: PartyKind) => ({
  displayName,
  nameKey: normalizeText(displayName).slice(0, 300),
  matchKey: matchKey(displayName, kind).slice(0, 300),
});

export const personName = (p: { firstName: string; lastName?: string | null }): string =>
  [p.firstName, p.lastName].filter(Boolean).join(' ');

export const normalizeContact = (type: ContactPoint['type'], value: string): string =>
  type === 'email'
    ? normalizeEmail(value)
    : type === 'other'
      ? normalizeText(value)
      : normalizePhone(value);

/** Escritura y reglas de los datos que componen un registro de cliente. */
@Injectable()
export class PartyWriter {
  /** Los valores de listas existen, son de la lista esperada y están activos (salvo los actuales). */
  async assertListValues(
    tx: Tx,
    input: Record<string, unknown>,
    current: Record<string, unknown> = {},
  ): Promise<void> {
    for (const [field, listKey] of Object.entries(LIST_FIELDS)) {
      const id = input[field];
      if (typeof id !== 'string' || id === current[field]) continue;
      const found = await tx.listValue.count({ where: { id, listKey, isActive: true } });
      if (found === 0) throw invalid(field, 'not_found');
    }
  }

  async assertAssignees(
    tx: Tx,
    input: { ownerId?: string | null; teamId?: string | null },
  ): Promise<void> {
    if (input.ownerId) {
      const ownerId = input.ownerId;
      const count = () => tx.member.count({ where: { id: ownerId, status: 'active' } });
      const batch = writeBatch.current();
      const n = await (batch ? batch.remember(`member:${ownerId}`, count) : count());
      if (n === 0) throw invalid('ownerId', 'not_found');
    }
    if (input.teamId) {
      const teamId = input.teamId;
      const count = () => tx.team.count({ where: { id: teamId, isActive: true } });
      const batch = writeBatch.current();
      const n = await (batch ? batch.remember(`team:${teamId}`, count) : count());
      if (n === 0) throw invalid('teamId', 'not_found');
    }
  }

  /** Columnas derivadas de una empresa y unicidad de la identificación fiscal (D32). */
  async companyColumns(
    tx: Tx,
    partyId: string,
    next: {
      taxId: string | null;
      structureType: CompanyStructure;
      domain: string | null;
      website: string | null;
    },
  ) {
    const taxIdKey = next.taxId ? normalizeTaxId(next.taxId) || null : null;
    const taxIdUnique =
      taxIdKey !== null &&
      next.structureType !== 'branch' &&
      next.structureType !== 'business_unit';
    if (taxIdUnique) {
      const taken = await tx.company.findFirst({
        where: { taxIdKey, taxIdUnique: true, partyId: { not: partyId } },
        select: { partyId: true },
      });
      if (taken) {
        throw new AppError(ErrorCode.conflict, undefined, [
          { path: 'taxId', code: 'tax_id_taken' },
        ]);
      }
    }
    const website =
      next.website && !/^https?:\/\//i.test(next.website)
        ? `https://${next.website}`
        : next.website;
    if (website && !URL.canParse(website)) throw invalid('website', 'invalid_url');
    const domain = next.domain ? normalizeDomain(next.domain) : null;
    if (next.domain && !domain) throw invalid('domain', 'invalid_domain');
    return { taxId: next.taxId, taxIdKey, taxIdUnique, website, domain };
  }

  /** Define la empresa matriz: sin ciclos y con profundidad limitada. */
  async assertParent(tx: Tx, companyId: string, parentId: string): Promise<void> {
    // Dos cambios simultáneos podrían formar un ciclo entre ambos.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${currentOrganizationId()}:hierarchy`}, 0))`;
    const parent = await tx.company.count({
      where: { partyId: parentId, party: { deletedAt: null } },
    });
    if (parent === 0) throw invalid('parentCompanyId', 'not_found');
    const [row] = await tx.$queryRaw<{ cycle: boolean; above: number; below: number }[]>`
      WITH RECURSIVE up AS (
        SELECT party_id, parent_company_id, 1 AS level FROM company WHERE party_id = ${parentId}::uuid
        UNION ALL
        SELECT c.party_id, c.parent_company_id, up.level + 1
          FROM company c JOIN up ON c.party_id = up.parent_company_id WHERE up.level < 50
      ), down AS (
        SELECT party_id, 1 AS level FROM company WHERE party_id = ${companyId}::uuid
        UNION ALL
        SELECT c.party_id, down.level + 1
          FROM company c JOIN down ON c.parent_company_id = down.party_id WHERE down.level < 50
      )
      SELECT EXISTS (SELECT 1 FROM up WHERE party_id = ${companyId}::uuid) AS cycle,
             (SELECT max(level) FROM up)::int AS above,
             coalesce((SELECT max(level) FROM down), 1)::int AS below`;
    if (row?.cycle || parentId === companyId) throw invalid('parentCompanyId', 'hierarchy_cycle');
    if ((row?.above ?? 0) + (row?.below ?? 1) > MAX_COMPANY_DEPTH) {
      throw invalid('parentCompanyId', 'hierarchy_too_deep');
    }
  }

  /**
   * Reemplaza los datos de contacto conservando los ids de los que ya existían.
   * `fresh`: el registro se acaba de crear y no tiene ninguno (ahorra lecturas en importaciones).
   */
  async setContactPoints(
    tx: Tx,
    owner: string | (RecordRef & { kind: 'party' | 'lead' }),
    input: ContactPointInput[],
    { fresh = false }: { fresh?: boolean } = {},
  ): Promise<void> {
    if (fresh && input.length === 0) return;
    const organizationId = currentOrganizationId();
    // Las oportunidades no tienen datos de contacto propios.
    const column = linkColumn(typeof owner === 'string' ? partyRef(owner) : owner) as
      { partyId: string } | { leadId: string };
    const existing = new Set(
      fresh
        ? []
        : (await tx.contactPoint.findMany({ where: column, select: { id: true } })).map(
            (c) => c.id,
          ),
    );
    const kept = input.flatMap((c) => (c.id && existing.has(c.id) ? [c.id] : []));
    if (!fresh) await tx.contactPoint.deleteMany({ where: { ...column, id: { notIn: kept } } });
    const created: Prisma.ContactPointCreateManyInput[] = [];
    const seenPrimary = new Set<boolean>();
    const seen = new Set<string>();
    for (const [sort, c] of input.entries()) {
      const normalizedValue = normalizeContact(c.type, c.value);
      if (!normalizedValue) throw invalid(`contactPoints.${sort}.value`, 'invalid');
      const same = `${c.type}:${normalizedValue}`;
      if (seen.has(same)) throw invalid(`contactPoints.${sort}.value`, 'duplicated');
      seen.add(same);
      // Un principal entre los correos y otro entre los teléfonos.
      const isEmail = c.type === 'email';
      const isPrimary = c.isPrimary && !seenPrimary.has(isEmail);
      if (isPrimary) seenPrimary.add(isEmail);
      const data = {
        type: c.type,
        label: c.label,
        value: c.value,
        normalizedValue,
        isPrimary,
        sort,
      };
      if (c.id && existing.has(c.id)) {
        await tx.contactPoint.update({ where: { id: c.id }, data });
      } else {
        created.push({ id: newId(), organizationId, ...column, ...data });
      }
    }
    if (created.length > 0) await tx.contactPoint.createMany({ data: created });
  }

  async setAddresses(
    tx: Tx,
    partyId: string,
    input: AddressInput[],
    { fresh = false }: { fresh?: boolean } = {},
  ): Promise<void> {
    const organizationId = currentOrganizationId();
    if (!fresh) await tx.address.deleteMany({ where: { partyId } });
    const primary = Math.max(
      0,
      input.findIndex((a) => a.isPrimary),
    );
    const rows: Prisma.AddressCreateManyInput[] = [];
    for (const [sort, address] of input.entries()) {
      const { id: _id, isPrimary: _primary, type, ...rest } = address;
      if (!Object.values(rest).some(Boolean)) throw invalid(`addresses.${sort}`, 'required');
      rows.push({
        id: newId(),
        organizationId,
        partyId,
        type,
        ...rest,
        isPrimary: sort === primary,
        sort,
      });
    }
    if (rows.length > 0) await tx.address.createMany({ data: rows });
  }
}
