import { Inject, Injectable } from '@nestjs/common';
import {
  DomainEventType,
  ErrorCode,
  type ConvertLead,
  type ConvertResult,
  type CreateCustomer,
} from '@crm/contracts';
import { Prisma, type Lead } from '@crm/db';
import type { Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import type { Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import type { AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { TimelineRecorder } from '../collaboration/timeline-recorder';
import { CustomersService } from '../customers/customers.service';
import { refreshInteractionDates } from '../customers/interaction-dates';
import { PartyAccess } from '../customers/party-access';
import { RelationsService } from '../customers/relations.service';
import { OpportunitiesService } from '../sales/opportunities.service';
import { OpportunityAccess } from '../sales/opportunity-access';
import { LeadAccess } from './lead-access';
import { LeadStatusesService } from './lead-statuses.service';
import { LeadsService } from './leads.service';

type Side = 'person' | 'company';

/**
 * Conversión de un lead (F01). Todo ocurre en una sola transacción: si algo falla, no queda ningún
 * registro creado, vínculo ni cambio de estado a medias.
 */
@Injectable()
export class LeadConvertService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: LeadAccess,
    private readonly parties: PartyAccess,
    private readonly leads: LeadsService,
    private readonly statuses: LeadStatusesService,
    private readonly customers: CustomersService,
    private readonly relations: RelationsService,
    private readonly opportunities: OpportunitiesService,
    private readonly opportunityAccess: OpportunityAccess,
    private readonly timeline: TimelineRecorder,
    private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  convert(id: string, input: ConvertLead): Promise<ConvertResult> {
    const ctx = this.access.current();
    return this.tenantDb.run((tx) => this.convertIn(tx, ctx, id, input), { timeoutMs: 60_000 });
  }

  /** Separado para poder probar que un fallo intermedio no deja efectos. */
  async convertIn(
    tx: Tx,
    ctx: AccessContext,
    id: string,
    input: ConvertLead,
  ): Promise<ConvertResult> {
    const lead = await this.leads.editable(tx, ctx, id, 'leads.edit');
    if (lead.version !== input.version) throw new AppError(ErrorCode.versionConflict);
    const status = await tx.leadStatus.findFirstOrThrow({ where: { id: lead.statusId } });
    if (status.category === 'disqualified') {
      throw new AppError(ErrorCode.conflict, undefined, [
        { path: 'id', code: 'lead_disqualified' },
      ]);
    }
    if (!this.access.has(ctx, 'customers.view')) throw new AppError(ErrorCode.forbidden);

    const assignment = {
      ownerId: input.ownerId ?? lead.ownerId,
      teamId: input.teamId === undefined ? lead.teamId : input.teamId,
    };
    const tagIds = (await tx.tagAssignment.findMany({ where: { leadId: id } })).map((t) => t.tagId);
    const contacts = await tx.contactPoint.findMany({
      where: { leadId: id },
      orderBy: { sort: 'asc' },
    });
    // Los datos de contacto del lead van a la persona nueva o, si no hay, a la empresa nueva.
    const contactsTo: Side | null =
      input.person?.mode === 'create'
        ? 'person'
        : input.company?.mode === 'create'
          ? 'company'
          : null;
    const address =
      lead.city || lead.countryCode
        ? [
            {
              type: 'office' as const,
              city: lead.city,
              countryCode: lead.countryCode,
              isPrimary: true,
            },
          ]
        : undefined;

    const created: Side[] = [];
    const resolve = async (side: Side): Promise<string | null> => {
      const choice = input[side];
      if (!choice) return null;
      if (choice.mode === 'link') {
        const { party } = await this.parties.load(tx, ctx, choice.id, 'customers.edit', {
          lock: true,
        });
        if (party.kind !== side)
          throw new AppError(ErrorCode.validationFailed, undefined, [
            { path: `${side}.id`, code: 'invalid' },
          ]);
        // Un contacto pasa a prospecto; un cliente u otro estado se conserva.
        if (party.relationshipStatus === 'contact') {
          await this.customers.setStatus(tx, ctx, party.id, 'prospect');
        }
        return party.id;
      }
      const common = {
        ...assignment,
        relationshipStatus: 'prospect' as const,
        tagIds,
        ...(contactsTo === side
          ? {
              contactPoints: contacts.map((c) => ({
                type: c.type,
                label: c.label,
                value: c.value,
                isPrimary: c.isPrimary,
              })),
              addresses: address,
            }
          : {}),
      };
      const data: CreateCustomer =
        choice.mode === 'create' && side === 'person' && 'firstName' in choice
          ? {
              kind: 'person',
              ...common,
              firstName: choice.firstName,
              lastName: choice.lastName ?? null,
              jobTitle: choice.jobTitle ?? null,
            }
          : {
              kind: 'company',
              ...common,
              name: 'name' in choice ? choice.name : '',
              website: ('website' in choice ? choice.website : null) ?? lead.website,
            };
      created.push(side);
      return this.customers.createIn(tx, ctx, data, { sourceLeadId: id });
    };

    const personId = await resolve('person');
    const companyId = await resolve('company');
    if (personId && companyId) {
      const linked = await tx.partyRelationship.count({
        where: { personId, companyId, status: 'current' },
      });
      if (linked === 0) {
        await this.relations.link(tx, ctx, personId, {
          partyId: companyId,
          ...(input.person?.mode === 'create' && input.person.jobTitle
            ? { jobTitle: input.person.jobTitle }
            : {}),
        });
      }
    }
    const partyIds = [personId, companyId].filter((p): p is string => p !== null);
    await this.transferHistory(tx, lead, partyIds);

    // Oportunidad opcional (E5): de la empresa si la hay; si no, de la persona.
    let opportunityId: string | null = null;
    if (input.opportunity) {
      const o = input.opportunity;
      opportunityId = await this.opportunities.createIn(
        tx,
        ctx,
        {
          name: o.name,
          partyId: (companyId ?? personId) as string,
          primaryContactId: companyId && personId ? personId : null,
          ...(o.pipelineId ? { pipelineId: o.pipelineId } : {}),
          ...(o.stageId ? { stageId: o.stageId } : {}),
          amount: o.amount === undefined || o.amount === null ? null : String(o.amount),
          currency: o.currency ?? null,
          expectedCloseDate: o.expectedCloseDate ?? null,
          sourceId: lead.sourceId,
          ownerId: assignment.ownerId,
          teamId: assignment.teamId,
          contacts: [],
        },
        { sourceLeadId: id, trustedSource: true },
      );
    }

    const converted = await this.statuses.ofCategory(tx, 'converted');
    await this.leads.moveTo(tx, ctx, lead, converted.id, {
      convertedAt: this.clock.now(),
      convertedBy: ctx.memberId,
      convertedPersonId: personId,
      convertedCompanyId: companyId,
      convertedOpportunityId: opportunityId,
    });
    const names = await this.parties.refs(tx, ctx, partyIds);
    const opportunityRefs = await this.opportunityAccess.refs(tx, ctx, [opportunityId]);
    const result: ConvertResult = {
      person: personId ? (names.get(personId) ?? null) : null,
      company: companyId ? (names.get(companyId) ?? null) : null,
      opportunity: opportunityId ? (opportunityRefs.get(opportunityId) ?? null) : null,
    };
    await this.audit.record(tx, {
      category: 'data',
      action: 'lead.converted',
      entityType: 'lead',
      entityId: id,
      changes: {
        convertedPersonId: { from: null, to: personId },
        convertedCompanyId: { from: null, to: companyId },
        ...(opportunityId ? { convertedOpportunityId: { from: null, to: opportunityId } } : {}),
      },
      context: { created },
    });
    const payload = {
      lead: lead.displayName,
      person: result.person?.name ?? null,
      company: result.company?.name ?? null,
    };
    await this.timeline.add(tx, { type: 'converted', partyIds: [], leadIds: [id], payload });
    await this.timeline.add(tx, { type: 'created_from_lead', partyIds, payload });
    await this.leads.emit(tx, DomainEventType.leadConverted, id, {
      personId,
      companyId,
      opportunityId,
      created,
    });
    return result;
  }

  /**
   * Las actividades, notas, archivos y entradas de la línea de tiempo del lead pasan a estar
   * vinculados también a los registros resultantes. El lead conserva los suyos.
   */
  private async transferHistory(tx: Tx, lead: Lead, partyIds: string[]): Promise<void> {
    if (partyIds.length === 0) return;
    const [first] = partyIds;
    for (const partyId of partyIds) {
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO activity_link (id, organization_id, activity_id, party_id, is_primary)
        SELECT gen_random_uuid(), organization_id, activity_id, ${partyId}::uuid, false
          FROM activity_link WHERE lead_id = ${lead.id}::uuid
        ON CONFLICT DO NOTHING`);
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO note_link (id, organization_id, note_id, party_id)
        SELECT gen_random_uuid(), organization_id, note_id, ${partyId}::uuid
          FROM note_link WHERE lead_id = ${lead.id}::uuid
        ON CONFLICT DO NOTHING`);
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO file_link (id, organization_id, file_id, party_id)
        SELECT gen_random_uuid(), organization_id, file_id, ${partyId}::uuid
          FROM file_link WHERE lead_id = ${lead.id}::uuid
        ON CONFLICT DO NOTHING`);
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO timeline_entry_link (id, organization_id, entry_id, occurred_at, party_id)
        SELECT gen_random_uuid(), organization_id, entry_id, occurred_at, ${partyId}::uuid
          FROM timeline_entry_link WHERE lead_id = ${lead.id}::uuid
        ON CONFLICT DO NOTHING`);
    }
    // Donde el lead era el registro principal de la actividad, pasa a serlo el primer resultado.
    const primaries = await tx.activityLink.findMany({
      where: { leadId: lead.id, isPrimary: true },
      select: { activityId: true },
    });
    if (primaries.length > 0) {
      const activityIds = primaries.map((p) => p.activityId);
      await tx.activityLink.updateMany({
        where: { leadId: lead.id, activityId: { in: activityIds } },
        data: { isPrimary: false },
      });
      await tx.activityLink.updateMany({
        where: { partyId: first, activityId: { in: activityIds } },
        data: { isPrimary: true },
      });
    }
    await refreshInteractionDates(tx, partyIds);
  }
}
