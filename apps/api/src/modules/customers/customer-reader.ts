import { Injectable } from '@nestjs/common';
import type { CustomerDto, CustomerRow, CustomFieldDto, MemberRef } from '@crm/contracts';
import type { ContactPoint, Prisma } from '@crm/db';
import type { Tx } from '../../core/db/prisma.service';
import type { AccessContext } from '../access/access.service';
import { CustomFieldsService } from '../customization/custom-fields.service';
import { LookupsService } from '../customization/lookups.service';
import { PartyAccess } from './party-access';

export const ROW_INCLUDE = {
  team: { select: { id: true, name: true } },
  tags: { select: { tagId: true } },
  contactPoints: { orderBy: [{ isPrimary: 'desc' }, { sort: 'asc' }] },
  addresses: { orderBy: [{ isPrimary: 'desc' }, { sort: 'asc' }] },
  company: {
    include: {
      _count: {
        select: {
          relationships: { where: { status: 'current', person: { party: { deletedAt: null } } } },
        },
      },
    },
  },
  person: {
    include: { relationships: { where: { isPrimaryCompany: true }, select: { companyId: true } } },
  },
} satisfies Prisma.PartyInclude;

export type PartyRow = Prisma.PartyGetPayload<{ include: typeof ROW_INCLUDE }>;

export const dateOnly = (d: Date | null): string | null => d?.toISOString().slice(0, 10) ?? null;
const iso = (d: Date | null): string | null => d?.toISOString() ?? null;

export const mainEmail = (points: Pick<ContactPoint, 'type' | 'value'>[]): string | null =>
  points.find((c) => c.type === 'email')?.value ?? null;
export const mainPhone = (points: Pick<ContactPoint, 'type' | 'value'>[]): string | null =>
  points.find((c) => c.type !== 'email' && c.type !== 'other')?.value ?? null;

/** Convierte filas de la base en los DTO de listado y ficha, con lo que cada quien puede ver. */
@Injectable()
export class CustomerReader {
  constructor(
    private readonly access: PartyAccess,
    private readonly fields: CustomFieldsService,
    private readonly lookups: LookupsService,
  ) {}

  seesSensitive(ctx: AccessContext): boolean {
    return this.access.has(ctx, 'fields.sensitive.view');
  }

  async rows(
    tx: Tx,
    ctx: AccessContext,
    parties: PartyRow[],
    definitions: CustomFieldDto[],
  ): Promise<{ items: CustomerRow[]; refs: CustomerDto['refs'] }> {
    const sees = this.seesSensitive(ctx);
    const values = parties.map((p) =>
      this.fields.visible(
        definitions.filter((d) => d.entityType === p.kind),
        p.customFields,
        sees,
      ),
    );
    const referenced = (type: 'member' | 'record_ref') =>
      parties.flatMap((p, i) =>
        definitions
          .filter((d) => d.fieldType === type && d.entityType === p.kind)
          .map((d) => values[i]?.[d.key] as string | undefined),
      );
    const primary = (p: PartyRow) => p.person?.relationships[0]?.companyId;
    const members = await this.lookups.memberRefs(tx, [
      ...parties.map((p) => p.ownerId),
      ...referenced('member'),
    ]);
    const customers = await this.access.refs(tx, ctx, [
      ...parties.map(primary),
      ...referenced('record_ref'),
    ]);
    const items = parties.map((p, i): CustomerRow => {
      const address = p.addresses[0];
      return {
        id: p.id,
        kind: p.kind,
        name: p.displayName,
        relationshipStatus: p.relationshipStatus,
        owner: members.get(p.ownerId) as MemberRef,
        team: p.team,
        primaryCompany: customers.get(primary(p) ?? '') ?? null,
        contactCount: p.company?._count.relationships ?? null,
        tagIds: p.tags.map((t) => t.tagId),
        email: mainEmail(p.contactPoints),
        phone: mainPhone(p.contactPoints),
        industryId: p.industryId,
        segmentId: p.segmentId,
        sizeId: p.company?.sizeId ?? null,
        city: address?.city ?? null,
        countryCode: address?.countryCode ?? null,
        customFields: values[i] ?? {},
        lastInteractionAt: iso(p.lastInteractionAt),
        nextActivityAt: iso(p.nextActivityAt),
        createdAt: p.createdAt.toISOString(),
        updatedAt: p.updatedAt.toISOString(),
        version: p.version,
      };
    });
    return {
      items,
      refs: { members: Object.fromEntries(members), customers: Object.fromEntries(customers) },
    };
  }

  /** Ficha completa. Quien llama ya comprobó que el registro es visible. */
  async detail(tx: Tx, ctx: AccessContext, id: string): Promise<CustomerDto> {
    const p = await tx.party.findFirstOrThrow({ where: { id }, include: ROW_INCLUDE });
    const definitions = await this.fields.definitions(tx, p.kind);
    const { items, refs } = await this.rows(tx, ctx, [p], definitions);
    const record = await this.access.record(tx, ctx, p);
    const authors = await this.lookups.memberRefs(tx, [p.createdBy, p.updatedBy]);
    const parents = await this.access.refs(tx, ctx, [p.company?.parentCompanyId]);
    const can = (permission: Parameters<PartyAccess['allows']>[1]) =>
      this.access.allows(ctx, permission, record);
    return {
      ...(items[0] as CustomerRow),
      customerSince: dateOnly(p.customerSince),
      paymentTermsId: p.paymentTermsId,
      preferredCurrency: p.preferredCurrency,
      preferredLocale: p.preferredLocale,
      commercialConditions: p.commercialConditions,
      preferences: p.preferences,
      contactPoints: p.contactPoints.map(({ id, type, label, value, isPrimary }) => ({
        id,
        type,
        label,
        value,
        isPrimary,
      })),
      addresses: p.addresses.map((a) => ({
        id: a.id,
        type: a.type,
        line1: a.line1,
        line2: a.line2,
        city: a.city,
        region: a.region,
        postalCode: a.postalCode,
        countryCode: a.countryCode,
        isPrimary: a.isPrimary,
      })),
      company: p.company && {
        legalName: p.company.legalName,
        taxId: p.company.taxId,
        taxIdType: p.company.taxIdType,
        domain: p.company.domain,
        website: p.company.website,
        structureType: p.company.structureType,
        parent: parents.get(p.company.parentCompanyId ?? '') ?? null,
      },
      person: p.person && {
        firstName: p.person.firstName,
        lastName: p.person.lastName,
        jobTitle: p.person.jobTitle,
        socialProfiles: p.person.socialProfiles as Record<string, string>,
      },
      createdBy: authors.get(p.createdBy ?? '') ?? null,
      updatedBy: authors.get(p.updatedBy ?? '') ?? null,
      refs,
      can: {
        edit: can('customers.edit'),
        assign: can('customers.assign'),
        delete: can('customers.delete'),
        merge: can('customers.merge'),
        share: can('customers.assign') || (p.ownerId === ctx.memberId && can('customers.edit')),
        history: this.access.has(ctx, 'audit.view'),
      },
    };
  }
}
