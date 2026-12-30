import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  ErrorCode,
  FLOW_ACTIONS,
  SHARING_PURPOSES,
  WEBHOOK_EVENTS,
  WEBHOOK_OBJECTS,
  webhookObjectOf,
  type CustomerEcosystemDto,
  type FlowCatalog,
  type HandoffDto,
  type HandoffTarget,
  type PurchaseSummaryDto,
  type SharingPurpose,
  type SubjectCandidate,
  type SupportSummaryDto,
  type WebhookEvent,
} from '@crm/contracts';
import type { Party } from '@crm/db';
import { newId, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { requestContext } from '../../core/context/request-context';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { AuditService } from '../audit/audit.service';
import { IdentityLinks } from '../customers/identity-links';
import { PartyAccess } from '../customers/party-access';
import {
  GLOBAL_IDENTITY_SERVICE,
  PRODUCT_GATEWAY,
  SHARING_POLICY_SERVICE,
  type GlobalIdentityService,
  type PolicyDecision,
  type ProductGateway,
  type SharingPolicyService,
  type SubjectKindPort,
} from '../platform/ports';
import { OpportunityAccess } from '../sales/opportunity-access';

const HANDOFF_PURPOSE: Record<HandoffTarget, SharingPurpose> = {
  projects: 'project_handoff',
  commerce: 'customer_handoff',
};

const invalid = (path: string, code: string): AppError =>
  new AppError(ErrorCode.validationFailed, undefined, [{ path, code }]);

/** Productos que nunca se muestran ni se aceptan como origen (§5.7). */
const EXCLUDED = new Set(['clinic']);

const kindOf = (party: Pick<Party, 'kind'>): SubjectKindPort =>
  party.kind === 'company' ? 'organization' : 'person';

/** Se queda sólo con los campos que la política permite. */
const allowedFields = <T extends Record<string, unknown>>(data: T, fields: readonly string[]) =>
  Object.fromEntries(Object.entries(data).filter(([k]) => fields.includes(k))) as Partial<T>;

/**
 * E17 (D06/DP11): vínculo de los clientes con la identidad global, consultas en vivo a Desk y
 * Commerce, creación dirigida a Projects y Commerce, y lo que llega de la plataforma (fusiones de
 * sujetos, cambios de política y señales de Desk). La política la decide la plataforma; el CRM la
 * aplica como origen y la vuelve a comprobar como destino.
 */
@Injectable()
export class EcosystemService {
  private readonly logger = new Logger(EcosystemService.name);

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly parties: PartyAccess,
    private readonly opportunities: OpportunityAccess,
    private readonly audit: AuditService,
    private readonly links: IdentityLinks,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(GLOBAL_IDENTITY_SERVICE) private readonly identity: GlobalIdentityService,
    @Inject(SHARING_POLICY_SERVICE) private readonly policies: SharingPolicyService,
    @Inject(PRODUCT_GATEWAY) private readonly products: ProductGateway,
  ) {}

  // ── Ficha del cliente ────────────────────────────────────────
  async customer(partyId: string): Promise<CustomerEcosystemDto> {
    const ctx = this.parties.current();
    return this.tenantDb.run(async (tx) => {
      const { party, record } = await this.parties.load(tx, ctx, partyId);
      const link = await this.links.active(tx, party.id);
      const canSupport = this.parties.has(ctx, 'customers.view_linked_support');
      const projection =
        link && canSupport
          ? await tx.sharedProjection.findFirst({
              where: { partyId, sourceProduct: 'desk', projectionType: 'support_summary' },
            })
          : null;
      const payload = (projection?.payload ?? {}) as Record<string, unknown>;
      const linkedBy = link?.linkedBy
        ? await tx.member.findUnique({
            where: { id: link.linkedBy },
            select: { id: true, displayName: true, avatarUrl: true, status: true },
          })
        : null;
      return {
        enabled: this.identity.enabled,
        link: link
          ? {
              subjectId: link.globalSubjectId,
              kind: link.subjectKind as SubjectKindPort,
              method: link.linkMethod as 'manual' | 'created_from',
              linkedAt: link.linkedAt.toISOString(),
              linkedBy: linkedBy
                ? {
                    id: linkedBy.id,
                    name: linkedBy.displayName,
                    avatarUrl: linkedBy.avatarUrl,
                    isActive: linkedBy.status === 'active',
                  }
                : null,
            }
          : null,
        canLink:
          this.identity.enabled &&
          !link &&
          this.parties.has(ctx, 'identity.link') &&
          this.parties.allows(ctx, 'customers.edit', record),
        canUnlink: this.identity.enabled && !!link && this.parties.has(ctx, 'identity.unlink'),
        canViewSupport: this.products.enabled && canSupport,
        canViewPurchases:
          this.products.enabled && this.parties.has(ctx, 'customers.view_linked_purchases'),
        support: projection
          ? {
              openTickets: Number(payload.openTickets ?? 0),
              criticalTickets: Number(payload.criticalTickets ?? 0),
              updatedAt: projection.sourceUpdatedAt.toISOString(),
            }
          : null,
      };
    });
  }

  /** Candidatos para vincular: sólo del mismo tipo y sin otro cliente del CRM vinculado. */
  async candidates(partyId: string, q: string): Promise<{ items: SubjectCandidate[] }> {
    const ctx = this.parties.current();
    const party = await this.tenantDb.run(async (tx) => {
      const { party, record } = await this.parties.load(tx, ctx, partyId, 'customers.edit');
      this.assertCanLink(ctx, record);
      return party;
    });
    const found = await this.identity.search(this.platformOrgId(), kindOf(party), q);
    return {
      items: found
        .map((c) => ({ ...c, products: c.products.filter((p) => !EXCLUDED.has(p)) }))
        .filter(
          (c) => c.kind === kindOf(party) && c.products.length > 0 && !c.products.includes('crm'),
        )
        .slice(0, 20),
    };
  }

  async link(partyId: string, subjectId: string): Promise<CustomerEcosystemDto> {
    const ctx = this.parties.current();
    const org = this.platformOrgId();
    await this.tenantDb.run(async (tx) => {
      const { party, record } = await this.parties.load(tx, ctx, partyId, 'customers.edit', {
        lock: true,
      });
      this.assertCanLink(ctx, record);
      const subject = await this.identity.resolve(org, subjectId);
      if (!subject) throw invalid('subjectId', 'not_found');
      if (subject.kind !== kindOf(party)) throw invalid('subjectId', 'different_kind');
      await this.links.create(tx, party, subject.subjectId, 'manual', ctx.memberId);
    });
    return this.customer(partyId);
  }

  async unlink(partyId: string): Promise<CustomerEcosystemDto> {
    const ctx = this.parties.current();
    const org = this.platformOrgId();
    await this.tenantDb.run(async (tx) => {
      const { party } = await this.parties.load(tx, ctx, partyId, 'customers.view', { lock: true });
      if (!this.parties.has(ctx, 'identity.unlink')) throw new AppError(ErrorCode.forbidden);
      const link = await this.links.active(tx, party.id);
      if (!link) throw new AppError(ErrorCode.notFound);
      // Primero en la plataforma: si no responde, el vínculo sigue igual en los dos lados.
      await this.identity.unlink(org, { subjectId: link.globalSubjectId, localEntityId: party.id });
      await this.links.end(tx, link, 'manual', ctx.memberId);
    });
    return this.customer(partyId);
  }

  // ── Consultas en vivo ────────────────────────────────────────
  support(partyId: string): Promise<SupportSummaryDto> {
    return this.live(partyId, 'customers.view_linked_support', 'support_summary', async (s, d) => {
      const res = await this.products.deskSupport(this.platformOrgId(), s);
      if (!res) return null;
      const f = d.fields;
      return {
        available: true,
        openTickets: f.includes('openTickets') ? res.openTickets : 0,
        criticalTickets: f.includes('criticalTickets') ? res.criticalTickets : 0,
        tickets: f.includes('tickets') ? res.tickets.slice(0, 20) : [],
      };
    });
  }

  purchases(partyId: string): Promise<PurchaseSummaryDto> {
    return this.live(
      partyId,
      'customers.view_linked_purchases',
      'purchase_summary',
      async (s, d) => {
        const res = await this.products.commercePurchases(this.platformOrgId(), s);
        if (!res || !d.fields.includes('periods')) return null;
        return { available: true, currency: res.currency, periods: res.periods.slice(0, 8) };
      },
    );
  }

  private async live<T extends { available: boolean }>(
    partyId: string,
    permission: 'customers.view_linked_support' | 'customers.view_linked_purchases',
    purpose: SharingPurpose,
    fetch: (
      subjectId: string,
      decision: Extract<PolicyDecision, { allowed: true }>,
    ) => Promise<T | null>,
  ): Promise<T | { available: false; reason: 'not_linked' | 'not_shared' | 'unavailable' }> {
    const ctx = this.parties.current();
    const link = await this.tenantDb.run(async (tx) => {
      await this.parties.load(tx, ctx, partyId);
      return this.links.active(tx, partyId);
    });
    if (!this.parties.has(ctx, permission)) throw new AppError(ErrorCode.forbidden);
    if (!link) return { available: false, reason: 'not_linked' };
    try {
      const decision = await this.decide(purpose);
      if (!decision.allowed) return { available: false, reason: 'not_shared' };
      return (
        (await fetch(link.globalSubjectId, decision)) ?? { available: false, reason: 'not_shared' }
      );
    } catch (err) {
      this.logger.warn({ err, purpose }, 'Consulta a otro producto fallida');
      return { available: false, reason: 'unavailable' };
    }
  }

  // ── Creación dirigida ────────────────────────────────────────
  async handoffs(opportunityId: string): Promise<{ items: HandoffDto[] }> {
    const ctx = this.opportunities.current();
    const { opportunity, refs } = await this.tenantDb.run(async (tx) => {
      const opportunity = await this.opportunities.load(tx, ctx, opportunityId);
      const refs = await tx.externalReference.findMany({
        where: {
          entityType: 'opportunity',
          entityId: opportunityId,
          system: { in: ['projects', 'commerce'] },
        },
      });
      return { opportunity, refs };
    });
    const canEdit = this.opportunities.allows(ctx, 'opportunities.edit', opportunity);
    const items: HandoffDto[] = [];
    for (const target of ['projects', 'commerce'] as const) {
      const ref = refs.find((r) => r.system === target);
      const reference = ref
        ? {
            externalId: ref.externalId,
            label: String(
              (ref.metadata as Record<string, unknown> | null)?.label ?? ref.externalId,
            ),
            createdAt: ref.createdAt.toISOString(),
          }
        : null;
      let reason: HandoffDto['reason'] = null;
      if (!this.products.enabled) reason = 'disabled';
      else if (opportunity.status !== 'won') reason = 'not_won';
      else if (!canEdit) reason = 'forbidden';
      else if (!reference) {
        const decision = await this.decide(HANDOFF_PURPOSE[target]).catch(() => null);
        if (!decision?.allowed) reason = 'not_shared';
      }
      // Sin crear antes y sin motivo en contra: se puede crear. Con referencia, sólo se muestra.
      if (reference && reason === 'not_shared') reason = null;
      items.push({ target, allowed: !reference && reason === null, reason, reference });
    }
    return { items };
  }

  async handoff(opportunityId: string, target: HandoffTarget): Promise<{ items: HandoffDto[] }> {
    const ctx = this.opportunities.current();
    const org = this.platformOrgId();
    const organizationId = requestContext.require().organizationId ?? '';
    if (!this.products.enabled) throw new AppError(ErrorCode.ecosystemUnavailable);

    const decision = await this.decide(HANDOFF_PURPOSE[target]);
    if (!decision.allowed) throw new AppError(ErrorCode.sharingNotAllowed);

    // 1. Datos a enviar, con el cliente vinculado (Commerce necesita el sujeto: se crea si falta).
    const prepared = await this.tenantDb.run(async (tx) => {
      const opportunity = await this.opportunities.load(
        tx,
        ctx,
        opportunityId,
        'opportunities.edit',
        {
          lock: true,
        },
      );
      if (opportunity.status !== 'won') throw invalid('opportunityId', 'not_won');
      const existing = await tx.externalReference.findFirst({
        where: { system: target, entityType: 'opportunity', entityId: opportunityId },
      });
      if (existing) throw new AppError(ErrorCode.handoffExists);
      const party = await tx.party.findFirstOrThrow({
        where: { id: opportunity.partyId },
        include: {
          company: true,
          contactPoints: { orderBy: [{ isPrimary: 'desc' }, { sort: 'asc' }] },
        },
      });
      let link = await this.links.active(tx, party.id);
      if (!link && target === 'commerce') {
        const subjectId = await this.identity.create(org, kindOf(party));
        link = await this.links.create(tx, party, subjectId, 'created_from', ctx.memberId);
      }
      const lines = await this.acceptedLines(tx, opportunityId);
      const email = party.contactPoints.find((c) => c.type === 'email')?.value ?? null;
      const phone =
        party.contactPoints.find((c) => c.type === 'phone' || c.type === 'mobile')?.value ?? null;
      return { opportunity, party, subjectId: link?.globalSubjectId ?? null, lines, email, phone };
    });

    // 2. Llamada al otro producto, idempotente por oportunidad: repetirla no duplica.
    const idempotencyKey = `crm:${organizationId}:${opportunityId}:${target}`;
    const { opportunity, party, subjectId, lines } = prepared;
    let externalId: string;
    let label: string;
    if (target === 'commerce') {
      const res = await this.products.commerceHandoff(org, {
        idempotencyKey,
        subjectId: subjectId!,
        customer: allowedFields(
          {
            name: party.displayName,
            legalName: party.company?.legalName ?? null,
            taxId: party.company?.taxId ?? null,
            email: prepared.email,
            phone: prepared.phone,
          },
          decision.fields,
        ),
        lines: decision.fields.includes('lines') ? lines : [],
      });
      externalId = res.orderId;
      label = res.number;
    } else {
      const res = await this.products.projectsHandoff(org, {
        idempotencyKey,
        subjectId,
        data: allowedFields(
          {
            opportunityName: opportunity.name,
            customerName: party.displayName,
            amount: opportunity.amount
              ? { value: opportunity.amount.toString(), currency: opportunity.currency }
              : null,
            lines,
          },
          decision.fields,
        ),
      });
      externalId = res.projectId;
      label = res.name;
    }

    // 3. Referencia local y auditoría.
    await this.tenantDb.run(async (tx) => {
      const created = await tx.externalReference.createMany({
        data: [
          {
            id: newId(),
            organizationId: currentOrganizationId(),
            system: target,
            entityType: 'opportunity',
            entityId: opportunityId,
            externalId,
            metadata: { label },
          },
        ],
        skipDuplicates: true,
      });
      if (created.count === 0) return;
      await this.audit.record(tx, {
        category: 'data',
        action: 'opportunity.handed_off',
        entityType: 'opportunity',
        entityId: opportunityId,
        changes: { [target]: { from: null, to: label } },
        context: { target, externalId, policy: decision.ref },
      });
    });
    return this.handoffs(opportunityId);
  }

  /** Líneas de la última propuesta aceptada (sin componentes de paquete). */
  private async acceptedLines(tx: Tx, opportunityId: string) {
    const proposal = await tx.proposal.findFirst({
      where: {
        opportunityId,
        status: 'accepted',
        acceptedVersionId: { not: null },
        deletedAt: null,
      },
      orderBy: { decidedAt: 'desc' },
      select: { acceptedVersionId: true, currency: true },
    });
    if (!proposal?.acceptedVersionId) return [];
    const lines = await tx.proposalLine.findMany({
      where: { versionId: proposal.acceptedVersionId, parentLineId: null },
      orderBy: { sort: 'asc' },
    });
    return lines.map((l) => ({
      name: l.name,
      quantity: l.quantity.toString(),
      unit: l.unitLabel,
      unitPrice: l.unitPrice.toString(),
      total: l.lineTotal.toString(),
      currency: proposal.currency,
      recurrence: l.recurrence,
    }));
  }

  // ── Flow ─────────────────────────────────────────────────────
  flowCatalog(): FlowCatalog {
    return {
      version: 1,
      triggers: (Object.keys(WEBHOOK_EVENTS) as WebhookEvent[]).map((event) => {
        const object = webhookObjectOf(event);
        return { event, object, scope: `${WEBHOOK_OBJECTS[object]}.read` };
      }),
      actions: FLOW_ACTIONS.map((a) => ({ ...a })),
    };
  }

  // ── Eventos de la plataforma y de otros productos (C08, §5.9) ──
  /** `subject.merged`: el vínculo pasa al sobreviviente. Si ya había otro cliente con él, se corta. */
  async subjectMerged(
    organizationId: string,
    survivorId: string,
    mergedId: string,
  ): Promise<boolean> {
    return this.tenantDb.run(
      async (tx) => {
        const merged = await tx.identityLink.findFirst({
          where: { globalSubjectId: mergedId, status: 'active' },
        });
        if (!merged) return false;
        const survivor = await tx.identityLink.findFirst({
          where: { globalSubjectId: survivorId, status: 'active' },
        });
        if (survivor) {
          // Dos clientes del CRM para el mismo sujeto: queda el del sobreviviente y el duplicado
          // local se resuelve con la fusión de clientes.
          await this.links.end(tx, merged, 'subject_merged', null);
          return true;
        }
        await tx.identityLink.update({
          where: { id: merged.id },
          data: { globalSubjectId: survivorId },
        });
        await this.audit.record(tx, {
          category: 'data',
          action: 'party.identity_relinked',
          entityType: 'party',
          entityId: merged.partyId,
          changes: { globalSubjectId: { from: mergedId, to: survivorId } },
        });
        return true;
      },
      { organizationId },
    );
  }

  /** `sharing_policy.changed`: si ya no se permite, se borran las proyecciones de ese origen. */
  async policyChanged(organizationId: string, platformOrgId: string): Promise<boolean> {
    const decision = await this.policies.decide({
      platformOrgId,
      ...SHARING_PURPOSES.support_summary,
      purpose: 'support_summary',
    });
    if (decision.allowed) return false;
    return this.tenantDb.run(
      async (tx) => {
        const { count } = await tx.sharedProjection.deleteMany({
          where: { sourceProduct: 'desk', projectionType: 'support_summary' },
        });
        return count > 0;
      },
      { organizationId },
    );
  }

  /** `desk.support_summary.changed`: proyección con los campos que permite la política. */
  async supportSignal(
    organizationId: string,
    platformOrgId: string,
    data: { subjectId: string; openTickets: number; criticalTickets: number; updatedAt: Date },
  ): Promise<boolean> {
    const decision = await this.policies.decide({
      platformOrgId,
      ...SHARING_PURPOSES.support_summary,
      purpose: 'support_summary',
    });
    if (!decision.allowed) return false;
    const payload = allowedFields(
      { openTickets: data.openTickets, criticalTickets: data.criticalTickets },
      decision.fields,
    );
    return this.tenantDb.run(
      async (tx) => {
        const link = await tx.identityLink.findFirst({
          where: { globalSubjectId: data.subjectId, status: 'active' },
        });
        if (!link) return false;
        const current = await tx.sharedProjection.findFirst({
          where: {
            partyId: link.partyId,
            sourceProduct: 'desk',
            projectionType: 'support_summary',
          },
        });
        // Sin garantía de orden (C08): sólo se aplica lo más nuevo.
        if (current && current.sourceUpdatedAt >= data.updatedAt) return false;
        const values = {
          payload,
          policyRef: decision.ref,
          sourceUpdatedAt: data.updatedAt,
          receivedAt: this.clock.now(),
        };
        if (current) await tx.sharedProjection.update({ where: { id: current.id }, data: values });
        else
          await tx.sharedProjection.create({
            data: {
              id: newId(),
              organizationId,
              partyId: link.partyId,
              sourceProduct: 'desk',
              projectionType: 'support_summary',
              ...values,
            },
          });
        return true;
      },
      { organizationId },
    );
  }

  private assertCanLink(
    ctx: ReturnType<PartyAccess['current']>,
    record: Parameters<PartyAccess['allows']>[2],
  ) {
    if (!this.identity.enabled) throw new AppError(ErrorCode.ecosystemUnavailable);
    if (
      !this.parties.has(ctx, 'identity.link') ||
      !this.parties.allows(ctx, 'customers.edit', record)
    )
      throw new AppError(ErrorCode.forbidden);
  }

  private decide(purpose: SharingPurpose): Promise<PolicyDecision> {
    const { source, target } = SHARING_PURPOSES[purpose];
    return this.policies.decide({ platformOrgId: this.platformOrgId(), source, target, purpose });
  }

  private platformOrgId(): string {
    const org = requestContext.require().platformOrgId;
    if (!org) throw new AppError(ErrorCode.ecosystemUnavailable);
    return org;
  }
}
