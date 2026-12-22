import { Injectable } from '@nestjs/common';
import type {
  CustomerRef,
  RenewalDto,
  RenewalRow,
  ServiceDto,
  ServiceRow,
  ServiceTermDto,
} from '@crm/contracts';
import type { ContractedService, Renewal, ServiceTerm } from '@crm/db';
import type { Tx } from '../../core/db/prisma.service';
import type { AccessContext } from '../access/access.service';
import { PartyAccess } from '../customers/party-access';
import { LookupsService } from '../customization/lookups.service';
import { OpportunityAccess } from '../sales/opportunity-access';
import { ServiceAccess } from './service-access';
import { day } from './service-terms';

const UNKNOWN_PARTY = (id: string): CustomerRef => ({
  id,
  kind: 'company',
  name: '',
  restricted: true,
});

const termDto = (t: ServiceTerm): ServiceTermDto => ({
  id: t.id,
  termNumber: t.termNumber,
  startDate: day(t.startDate),
  endDate: t.endDate ? day(t.endDate) : null,
  amount: t.amount.toFixed(2),
  currency: t.currency,
  amountBase: t.amountBase?.toFixed(2) ?? null,
  renewalId: t.renewalId,
});

/** Variación del importe en moneda base, en %. Sin base de alguno de los dos, no se informa. */
function variation(from: ServiceTerm | undefined, to: ServiceTerm | undefined): string | null {
  if (!from?.amountBase || !to?.amountBase || from.amountBase.isZero()) return null;
  return to.amountBase.div(from.amountBase).minus(1).mul(100).toDecimalPlaces(1).toFixed(1);
}

@Injectable()
export class ServiceReader {
  constructor(
    private readonly access: ServiceAccess,
    private readonly parties: PartyAccess,
    private readonly opportunities: OpportunityAccess,
    private readonly lookups: LookupsService,
  ) {}

  async rows(tx: Tx, ctx: AccessContext, services: ContractedService[]): Promise<ServiceRow[]> {
    if (services.length === 0) return [];
    const termIds = services.map((s) => s.currentTermId).filter((x): x is string => Boolean(x));
    const [terms, renewals, parties, members, teams, products, health] = await Promise.all([
      tx.serviceTerm.findMany({ where: { id: { in: termIds } } }),
      tx.renewal.findMany({ where: { termId: { in: termIds } } }),
      this.parties.refs(
        tx,
        ctx,
        services.map((s) => s.partyId),
      ),
      this.lookups.memberRefs(
        tx,
        services.map((s) => s.ownerId),
      ),
      tx.team.findMany({
        where: { id: { in: services.map((s) => s.teamId).filter(Boolean) as string[] } },
        select: { id: true, name: true },
      }),
      tx.product.findMany({
        where: { id: { in: services.map((s) => s.productId).filter(Boolean) as string[] } },
        select: { id: true, name: true },
      }),
      tx.party.findMany({
        where: { id: { in: services.map((s) => s.partyId) } },
        select: { id: true, healthStatus: true },
      }),
    ]);
    const opps = await this.opportunities.refs(
      tx,
      ctx,
      renewals.map((r) => r.opportunityId),
    );
    return services.map((s) => {
      const term = terms.find((t) => t.id === s.currentTermId);
      const renewal = renewals.find((r) => r.termId === s.currentTermId);
      const party = parties.get(s.partyId) ?? UNKNOWN_PARTY(s.partyId);
      return {
        id: s.id,
        name: s.name,
        party,
        product: products.find((p) => p.id === s.productId) ?? null,
        status: s.status,
        renewalMode: s.renewalMode,
        recurrence: s.recurrence,
        recurringAmount: s.recurringAmount.toFixed(2),
        currency: s.currency,
        termMonths: s.termMonths,
        currentTerm: term ? termDto(term) : null,
        renewal: renewal
          ? {
              id: renewal.id,
              status: renewal.status,
              dueDate: day(renewal.dueDate),
              opportunity: opps.get(renewal.opportunityId ?? '') ?? null,
            }
          : null,
        owner: members.get(s.ownerId) ?? {
          id: s.ownerId,
          name: '',
          avatarUrl: null,
          isActive: false,
        },
        team: teams.find((t) => t.id === s.teamId) ?? null,
        // La salud es del cliente: se muestra sólo si quien consulta puede verlo.
        health: party.restricted
          ? null
          : (health.find((h) => h.id === s.partyId)?.healthStatus ?? null),
        createdAt: s.createdAt.toISOString(),
        updatedAt: s.updatedAt.toISOString(),
        version: s.version,
      } satisfies ServiceRow;
    });
  }

  async detail(tx: Tx, ctx: AccessContext, service: ContractedService): Promise<ServiceDto> {
    const [row] = await this.rows(tx, ctx, [service]);
    const terms = await tx.serviceTerm.findMany({
      where: { contractedServiceId: service.id },
      orderBy: { termNumber: 'desc' },
    });
    const renewals = await tx.renewal.findMany({
      where: { contractedServiceId: service.id },
      orderBy: { dueDate: 'desc' },
    });
    const [origin, line] = await Promise.all([
      this.opportunities.refs(tx, ctx, [service.originOpportunityId]),
      service.originProposalLineId
        ? tx.proposalLine.findFirst({
            where: { id: service.originProposalLineId },
            select: {
              proposalVersion: { select: { proposal: { select: { id: true, number: true } } } },
            },
          })
        : null,
    ]);
    const record = { ownerId: service.ownerId, teamId: service.teamId };
    const editable =
      this.access.allows(ctx, 'services.edit', record) &&
      service.status !== 'cancelled' &&
      !service.deletedAt;
    return {
      ...(row as ServiceRow),
      description: service.description,
      renewalNoticeDays: service.renewalNoticeDays,
      originOpportunity: origin.get(service.originOpportunityId ?? '') ?? null,
      originProposal: line?.proposalVersion.proposal ?? null,
      cancelledAt: service.cancelledAt?.toISOString() ?? null,
      cancelReasonId: service.cancelReasonId,
      cancelComment: service.cancelComment,
      terms: terms.map(termDto),
      renewals: await this.renewals(tx, ctx, renewals, terms),
      can: {
        edit: editable,
        renew: editable && this.access.has(ctx, 'opportunities.create'),
        delete: this.access.allows(ctx, 'services.delete', record),
        createOpportunity: this.access.has(ctx, 'opportunities.create'),
      },
    };
  }

  async renewals(
    tx: Tx,
    ctx: AccessContext,
    renewals: Renewal[],
    known: ServiceTerm[] = [],
  ): Promise<RenewalDto[]> {
    if (renewals.length === 0) return [];
    const wanted = renewals
      .flatMap((r) => [r.termId, r.newTermId])
      .filter((id): id is string => Boolean(id) && !known.some((t) => t.id === id));
    const terms = [
      ...known,
      ...(wanted.length ? await tx.serviceTerm.findMany({ where: { id: { in: wanted } } }) : []),
    ];
    const [opps, members] = await Promise.all([
      this.opportunities.refs(
        tx,
        ctx,
        renewals.map((r) => r.opportunityId),
      ),
      this.lookups.memberRefs(
        tx,
        renewals.flatMap((r) => [r.ownerId, r.decidedBy]),
      ),
    ]);
    return renewals.map((r) => {
      const from = terms.find((t) => t.id === r.termId);
      const to = terms.find((t) => t.id === r.newTermId);
      return {
        id: r.id,
        serviceId: r.contractedServiceId,
        termId: r.termId,
        dueDate: day(r.dueDate),
        status: r.status,
        opportunity: opps.get(r.opportunityId ?? '') ?? null,
        from: {
          amount: from?.amount.toFixed(2) ?? '0.00',
          currency: from?.currency ?? '',
          amountBase: from?.amountBase?.toFixed(2) ?? null,
        },
        to: to
          ? {
              amount: to.amount.toFixed(2),
              currency: to.currency,
              amountBase: to.amountBase?.toFixed(2) ?? null,
            }
          : null,
        variationPct: variation(from, to),
        outcomeReasonId: r.outcomeReasonId,
        outcomeComment: r.outcomeComment,
        isAutomatic: r.isAutomatic,
        decidedAt: r.decidedAt?.toISOString() ?? null,
        decidedBy: members.get(r.decidedBy ?? '') ?? null,
        owner: members.get(r.ownerId) ?? {
          id: r.ownerId,
          name: '',
          avatarUrl: null,
          isActive: false,
        },
        version: r.version,
      } satisfies RenewalDto;
    });
  }

  async renewalRows(
    tx: Tx,
    ctx: AccessContext,
    renewals: (Renewal & { service: ContractedService })[],
  ): Promise<RenewalRow[]> {
    const base = await this.renewals(tx, ctx, renewals);
    const [parties, health] = await Promise.all([
      this.parties.refs(
        tx,
        ctx,
        renewals.map((r) => r.service.partyId),
      ),
      tx.party.findMany({
        where: { id: { in: renewals.map((r) => r.service.partyId) } },
        select: { id: true, healthStatus: true },
      }),
    ]);
    return renewals.map((r, i) => {
      const party = parties.get(r.service.partyId) ?? UNKNOWN_PARTY(r.service.partyId);
      return {
        ...(base[i] as RenewalDto),
        service: {
          id: r.service.id,
          name: r.service.name,
          recurrence: r.service.recurrence,
          renewalMode: r.service.renewalMode,
        },
        party,
        health: party.restricted
          ? null
          : (health.find((h) => h.id === r.service.partyId)?.healthStatus ?? null),
      };
    });
  }
}
