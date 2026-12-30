import type { LeadPriority, LeadScoreDto } from '@crm/contracts';
import { Injectable } from '@nestjs/common';
import type { LeadDto, LeadRow, MemberRef, PermissionKey } from '@crm/contracts';
import type { Prisma } from '@crm/db';
import type { Tx } from '../../core/db/prisma.service';
import type { AccessContext } from '../access/access.service';
import { mainEmail, mainPhone } from '../customers/customer-reader';
import { PartyAccess } from '../customers/party-access';
import { CustomFieldsService } from '../customization/custom-fields.service';
import { customRefs, referencedIds } from '../customization/custom-refs';
import { LookupsService } from '../customization/lookups.service';
import { OpportunityAccess } from '../sales/opportunity-access';
import { LeadAccess } from './lead-access';

export const LEAD_INCLUDE = {
  team: { select: { id: true, name: true } },
  tags: { select: { tagId: true }, orderBy: { tagId: 'asc' } },
  contactPoints: { orderBy: [{ isPrimary: 'desc' }, { sort: 'asc' }] },
  status: { select: { category: true } },
} satisfies Prisma.LeadInclude;
export type LeadWithRelations = Prisma.LeadGetPayload<{ include: typeof LEAD_INCLUDE }>;

const iso = (d: Date | null): string | null => d?.toISOString() ?? null;

@Injectable()
export class LeadReader {
  constructor(
    private readonly access: LeadAccess,
    private readonly parties: PartyAccess,
    private readonly lookups: LookupsService,
    private readonly opportunities: OpportunityAccess,
    private readonly fields: CustomFieldsService,
  ) {}

  async rows(tx: Tx, ctx: AccessContext, leads: LeadWithRelations[]): Promise<LeadRow[]> {
    const definitions = await this.fields.definitions(tx, 'lead');
    const seesSensitive = this.access.has(ctx, 'fields.sensitive.view');
    const values = leads.map((l) =>
      this.fields.visible(definitions, l.customFields, seesSensitive),
    );
    const [members, customers] = await Promise.all([
      this.lookups.memberRefs(tx, [
        ...leads.map((l) => l.ownerId),
        ...referencedIds(definitions, values, 'member'),
      ]),
      this.parties.refs(tx, ctx, referencedIds(definitions, values, 'record_ref')),
    ]);
    return leads.map((l, i) => ({
      id: l.id,
      name: l.displayName,
      firstName: l.firstName,
      lastName: l.lastName,
      companyName: l.companyName,
      jobTitle: l.jobTitle,
      email: mainEmail(l.contactPoints),
      phone: mainPhone(l.contactPoints),
      statusId: l.statusId,
      sourceId: l.sourceId,
      owner: members.get(l.ownerId) as MemberRef,
      team: l.team,
      tagIds: l.tags.map((t) => t.tagId),
      city: l.city,
      countryCode: l.countryCode,
      customFields: values[i] ?? {},
      customRefs: customRefs(definitions, values[i] ?? {}, members, customers),
      statusChangedAt: l.statusChangedAt.toISOString(),
      firstContactedAt: iso(l.firstContactedAt),
      lastInteractionAt: iso(l.lastInteractionAt),
      nextActivityAt: iso(l.nextActivityAt),
      score: l.score,
      priority: l.priority as LeadPriority | null,
      scoreReasons: (l.scoreReasons ?? []) as LeadScoreDto['reasons'],
      createdAt: l.createdAt.toISOString(),
      updatedAt: l.updatedAt.toISOString(),
      version: l.version,
    }));
  }

  /** Ficha completa. Quien llama ya comprobó que el lead es visible. */
  async detail(tx: Tx, ctx: AccessContext, id: string): Promise<LeadDto> {
    const l = await tx.lead.findFirstOrThrow({ where: { id }, include: LEAD_INCLUDE });
    const [row] = await this.rows(tx, ctx, [l]);
    const people = await this.lookups.memberRefs(tx, [l.createdBy, l.convertedBy]);
    const results = await this.parties.refs(tx, ctx, [l.convertedPersonId, l.convertedCompanyId]);
    const opportunity = await this.opportunities.refs(tx, ctx, [l.convertedOpportunityId]);
    const record = this.access.record(l);
    const active = l.status.category === 'open' || l.status.category === 'qualified';
    const converted = l.status.category === 'converted';
    const can = (permission: PermissionKey) => this.access.allows(ctx, permission, record);
    return {
      ...(row as LeadRow),
      website: l.website,
      sourceDetail: l.sourceDetail,
      contactPoints: l.contactPoints.map(({ id: cid, type, label, value, isPrimary }) => ({
        id: cid,
        type,
        label,
        value,
        isPrimary,
      })),
      qualifiedAt: iso(l.qualifiedAt),
      disqualifyReasonId: l.disqualifyReasonId,
      disqualifyComment: l.disqualifyComment,
      disqualifiedAt: iso(l.disqualifiedAt),
      convertedAt: iso(l.convertedAt),
      convertedBy: people.get(l.convertedBy ?? '') ?? null,
      convertedPerson: results.get(l.convertedPersonId ?? '') ?? null,
      convertedCompany: results.get(l.convertedCompanyId ?? '') ?? null,
      convertedOpportunity: opportunity.get(l.convertedOpportunityId ?? '') ?? null,
      createdBy: people.get(l.createdBy ?? '') ?? null,
      can: {
        // Un lead convertido queda en sólo lectura, salvo sus notas.
        edit: !converted && can('leads.edit'),
        delete: !converted && can('leads.delete'),
        assign: !converted && can('leads.assign'),
        convert:
          active &&
          can('leads.edit') &&
          this.access.has(ctx, 'customers.create') &&
          this.access.has(ctx, 'customers.view'),
      },
    };
  }
}
