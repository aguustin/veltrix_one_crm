import type { OpportunityRiskDto } from '@crm/contracts';
import { Injectable } from '@nestjs/common';
import type {
  CustomerRef,
  MemberRef,
  OpportunityDto,
  OpportunityRow,
  PermissionKey,
} from '@crm/contracts';
import type { Prisma } from '@crm/db';
import type { Tx } from '../../core/db/prisma.service';
import type { AccessContext } from '../access/access.service';
import { isWithinScope } from '../access/evaluate';
import { mainEmail, mainPhone } from '../customers/customer-reader';
import { PartyAccess } from '../customers/party-access';
import { CustomFieldsService } from '../customization/custom-fields.service';
import { customRefs, referencedIds } from '../customization/custom-refs';
import { LookupsService } from '../customization/lookups.service';
import type { RateTable } from './money';
import { OpportunityAccess } from './opportunity-access';

export const OPPORTUNITY_INCLUDE = {
  team: { select: { id: true, name: true } },
  tags: { select: { tagId: true }, orderBy: { tagId: 'asc' } },
  stage: { select: { probability: true, category: true } },
} satisfies Prisma.OpportunityInclude;
export type OpportunityWithRelations = Prisma.OpportunityGetPayload<{
  include: typeof OPPORTUNITY_INCLUDE;
}>;

const iso = (d: Date | null): string | null => d?.toISOString() ?? null;
const day = (d: Date | null): string | null => d?.toISOString().slice(0, 10) ?? null;

/** Probabilidad efectiva: la propia o la de la etapa (`prob(o)`). */
export const probabilityOf = (o: {
  probabilityOverride: number | null;
  stage: { probability: number };
}): number => o.probabilityOverride ?? o.stage.probability;

/** Un registro que ya no existe o que se purgó: se muestra sin enlace. */
const missing = (id: string): CustomerRef => ({ id, kind: 'company', name: '', restricted: true });

@Injectable()
export class OpportunityReader {
  constructor(
    private readonly access: OpportunityAccess,
    private readonly parties: PartyAccess,
    private readonly lookups: LookupsService,
    private readonly fields: CustomFieldsService,
  ) {}

  /** `rates`: tasas de hoy, para valuar las abiertas. Las cerradas usan su importe congelado. */
  async rows(
    tx: Tx,
    ctx: AccessContext,
    items: OpportunityWithRelations[],
    rates: RateTable,
  ): Promise<OpportunityRow[]> {
    const definitions = await this.fields.definitions(tx, 'opportunity');
    const seesSensitive = this.access.has(ctx, 'fields.sensitive.view');
    const values = items.map((o) =>
      this.fields.visible(definitions, o.customFields, seesSensitive),
    );
    const [members, parties] = await Promise.all([
      this.lookups.memberRefs(tx, [
        ...items.map((o) => o.ownerId),
        ...referencedIds(definitions, values, 'member'),
      ]),
      this.parties.refs(tx, ctx, [
        ...items.flatMap((o) => [o.partyId, o.primaryContactId]),
        ...referencedIds(definitions, values, 'record_ref'),
      ]),
    ]);
    return items.map((o, i) => {
      const open = o.status === 'open';
      const valuation = open
        ? rates.value(o.amount, o.currency)
        : {
            value: o.amountBase,
            // Cerrada sin importe en base: faltó la tasa al cerrar.
            missingRate: o.amount !== null && o.amountBase === null,
            staleRate: false,
          };
      return {
        id: o.id,
        name: o.name,
        party: parties.get(o.partyId) ?? missing(o.partyId),
        primaryContact: o.primaryContactId
          ? (parties.get(o.primaryContactId) ?? missing(o.primaryContactId))
          : null,
        pipelineId: o.pipelineId,
        stageId: o.stageId,
        status: o.status,
        dealType: o.dealType,
        amount: o.amount?.toFixed(2) ?? null,
        currency: o.currency,
        amountBase: {
          value: valuation.value?.toFixed(2) ?? null,
          missingRate: valuation.missingRate,
          staleRate: valuation.staleRate,
        },
        probability: probabilityOf(o),
        probabilityOverride: o.probabilityOverride,
        expectedCloseDate: day(o.expectedCloseDate),
        closedAt: iso(o.closedAt),
        lostReasonId: o.lostReasonId,
        sourceId: o.sourceId,
        owner: members.get(o.ownerId) as MemberRef,
        team: o.team,
        tagIds: o.tags.map((t) => t.tagId),
        customFields: values[i] ?? {},
        customRefs: customRefs(definitions, values[i] ?? {}, members, parties),
        stageEnteredAt: o.stageEnteredAt.toISOString(),
        isStalled: o.isStalled,
        stalledSince: iso(o.stalledSince),
        risk: {
          atRisk: o.atRisk,
          reasons: o.riskReasons as unknown as OpportunityRiskDto['reasons'],
          since: iso(o.riskSince),
        },
        nextActivityAt: iso(o.nextActivityAt),
        lastInteractionAt: iso(o.lastInteractionAt),
        createdAt: o.createdAt.toISOString(),
        updatedAt: o.updatedAt.toISOString(),
        version: o.version,
      };
    });
  }

  /** Ficha completa. Quien llama ya comprobó que la oportunidad es visible. */
  async detail(tx: Tx, ctx: AccessContext, id: string, rates: RateTable): Promise<OpportunityDto> {
    const o = await tx.opportunity.findFirstOrThrow({
      where: { id },
      include: OPPORTUNITY_INCLUDE,
    });
    const [row] = await this.rows(tx, ctx, [o], rates);
    const contacts = await tx.opportunityContact.findMany({
      where: { opportunityId: id },
      orderBy: { createdAt: 'asc' },
      include: {
        person: {
          select: {
            person: { select: { jobTitle: true } },
            contactPoints: {
              select: { type: true, value: true },
              orderBy: [{ isPrimary: 'desc' }, { sort: 'asc' }],
            },
          },
        },
      },
    });
    const [people, refs, lead, related] = await Promise.all([
      this.lookups.memberRefs(tx, [o.createdBy, o.closedBy, o.ownerAtCloseId]),
      this.parties.refs(
        tx,
        ctx,
        contacts.map((c) => c.personId),
      ),
      o.sourceLeadId
        ? tx.lead.findFirst({
            where: { id: o.sourceLeadId, deletedAt: null },
            select: { id: true, displayName: true, ownerId: true, teamId: true },
          })
        : null,
      o.primaryContactId && o.primaryContactId !== o.partyId
        ? tx.partyRelationship.count({
            where: {
              personId: o.primaryContactId,
              companyId: o.partyId,
              status: 'current',
            },
          })
        : 1,
    ]);
    const record = this.access.record(o);
    const open = o.status === 'open';
    const can = (permission: PermissionKey) => this.access.allows(ctx, permission, record);
    return {
      ...(row as OpportunityRow),
      fxRate: o.fxRate?.toString() ?? null,
      closeComment: o.closeComment,
      closedBy: people.get(o.closedBy ?? '') ?? null,
      sourceLead: lead
        ? {
            id: lead.id,
            name: lead.displayName,
            restricted: !this.access.allows(ctx, 'leads.view', lead),
          }
        : null,
      ownerAtClose: people.get(o.ownerAtCloseId ?? '') ?? null,
      contacts: contacts.map((c) => ({
        id: c.id,
        person: refs.get(c.personId) ?? missing(c.personId),
        roleId: c.roleId,
        isPrimary: c.personId === o.primaryContactId,
        jobTitle: c.person.person?.jobTitle ?? null,
        email: mainEmail(c.person.contactPoints),
        phone: mainPhone(c.person.contactPoints),
      })),
      createdBy: people.get(o.createdBy ?? '') ?? null,
      contactWarning: related === 0,
      renewal: await this.renewalOf(tx, ctx, o.renewalId),
      can: {
        // Una oportunidad cerrada sólo se reabre; sus notas y actividades siguen disponibles.
        edit: open && can('opportunities.edit'),
        delete: can('opportunities.delete'),
        assign: open && can('opportunities.assign'),
        editProbability: open && can('opportunities.edit_probability'),
        reopen: !open && can('opportunities.reopen'),
      },
    };
  }

  /** E9: el servicio cuya renovación gestiona, si quien consulta puede ver servicios. */
  private async renewalOf(
    tx: Tx,
    ctx: AccessContext,
    renewalId: string | null,
  ): Promise<OpportunityDto['renewal']> {
    if (!renewalId || ctx.permissions['services.view'].scope === 'none') return null;
    const r = await tx.renewal.findFirst({ where: { id: renewalId } });
    if (!r) return null;
    const service = await tx.contractedService.findFirst({
      where: { id: r.contractedServiceId, deletedAt: null },
      select: { id: true, name: true, ownerId: true, teamId: true },
    });
    if (!service || !isWithinScope(ctx.permissions['services.view'].scope, ctx, service)) {
      return null;
    }
    return {
      id: r.id,
      serviceId: service.id,
      serviceName: service.name,
      dueDate: r.dueDate.toISOString().slice(0, 10),
    };
  }
}
