import { Inject, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  type ProposalApprovalDto,
  type ProposalDto,
  type ProposalLineDto,
  type ProposalRow,
  type ProposalVersionDto,
  type TemplateBlock,
} from '@crm/contracts';
import type { Locale } from '@crm/i18n';
import type { Prisma, Proposal, ProposalLine, ProposalVersion } from '@crm/db';
import { localDate, type Clock } from '@crm/shared';
import { currencyDecimals, lineTotals, suggestDiscount, type Totals } from '@crm/shared/commerce';
import { CLOCK } from '../../core/clock/clock';
import type { Tx } from '../../core/db/prisma.service';
import { AppError } from '../../core/errors/app-error';
import type { AccessContext } from '../access/access.service';
import { isoDay, Pricing, type PricingSnapshot } from '../catalog/pricing';
import { LookupsService } from '../customization/lookups.service';
import { PartyAccess } from '../customers/party-access';
import { OpportunityAccess } from '../sales/opportunity-access';
import { approvalFacts, Approvals } from './approvals';
import { BRANDING_SOURCE, type BrandingSource } from './pdf';
import { ProposalAccess } from './proposal-access';
import type { RenderModel } from './proposal-render';

export const EDITABLE_VERSION = ['draft', 'changes_requested', 'approved'] as const;
export const OPEN_STATUSES = ['draft', 'pending_approval', 'approved', 'sent', 'expired'] as const;

export const DEFAULT_BLOCKS: TemplateBlock[] = [
  { type: 'header' },
  { type: 'intro' },
  { type: 'lines' },
  { type: 'totals' },
  { type: 'terms' },
  { type: 'notes' },
  { type: 'signature' },
];

type VersionWithContent = ProposalVersion & {
  sections: { id: string; title: string; sort: number }[];
  lines: ProposalLine[];
};

const discountOf = (type: string | null, value: Prisma.Decimal | null) =>
  type && value ? { type: type as 'percent' | 'amount', value: value.toFixed(4) } : null;

/** Lectura de propuestas: filas, ficha, versiones y el modelo del documento. */
@Injectable()
export class ProposalReader {
  constructor(
    private readonly access: ProposalAccess,
    private readonly parties: PartyAccess,
    private readonly opportunities: OpportunityAccess,
    private readonly lookups: LookupsService,
    private readonly pricing: Pricing,
    private readonly approvals: Approvals,
    @Inject(BRANDING_SOURCE) private readonly branding: BrandingSource,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async today(tx: Tx): Promise<string> {
    const { timezone } = await tx.orgSettings.findFirstOrThrow({ select: { timezone: true } });
    return localDate(this.clock.now(), timezone);
  }

  async rows(tx: Tx, ctx: AccessContext, proposals: Proposal[]): Promise<ProposalRow[]> {
    const [parties, opportunities, members, versions] = await Promise.all([
      this.parties.refs(
        tx,
        ctx,
        proposals.map((p) => p.partyId),
      ),
      this.opportunities.refs(
        tx,
        ctx,
        proposals.map((p) => p.opportunityId),
      ),
      this.lookups.memberRefs(
        tx,
        proposals.map((p) => p.ownerId),
      ),
      tx.proposalVersion.findMany({
        where: {
          id: { in: proposals.flatMap((p) => (p.currentVersionId ? [p.currentVersionId] : [])) },
        },
        select: { id: true, versionNumber: true },
      }),
    ]);
    return proposals.map((p) => ({
      id: p.id,
      number: p.number,
      title: p.title,
      party: parties.get(p.partyId) ?? {
        id: p.partyId,
        kind: 'company',
        name: '',
        restricted: true,
      },
      opportunity: opportunities.get(p.opportunityId) ?? {
        id: p.opportunityId,
        name: '',
        restricted: true,
      },
      versionNumber: versions.find((v) => v.id === p.currentVersionId)?.versionNumber ?? 1,
      status: p.status,
      currency: p.currency,
      total: p.total.toFixed(2),
      validUntil: isoDay(p.validUntil) as string,
      owner: members.get(p.ownerId) ?? {
        id: p.ownerId,
        name: '',
        avatarUrl: null,
        isActive: false,
      },
      sentAt: p.sentAt?.toISOString() ?? null,
      updatedAt: p.updatedAt.toISOString(),
      version: p.version,
    }));
  }

  async detail(tx: Tx, ctx: AccessContext, id: string): Promise<ProposalDto> {
    const p = await tx.proposal.findFirst({ where: { id, deletedAt: null } });
    if (!p || !p.currentVersionId) throw new AppError(ErrorCode.notFound);
    const [row] = await this.rows(tx, ctx, [p]);
    const [versions, decisions, opportunity, contact] = await Promise.all([
      tx.proposalVersion.findMany({
        where: { proposalId: id },
        orderBy: { versionNumber: 'desc' },
        select: {
          id: true,
          versionNumber: true,
          status: true,
          total: true,
          sentAt: true,
          createdAt: true,
        },
      }),
      tx.proposalDecision.findMany({
        where: { proposalId: id },
        orderBy: { recordedAt: 'desc' },
        include: {
          evidence: { select: { id: true, filename: true } },
          proposalVersion: { select: { versionNumber: true } },
        },
      }),
      tx.opportunity.findFirstOrThrow({ where: { id: p.opportunityId }, select: { status: true } }),
      this.parties.refs(tx, ctx, [p.contactPersonId]),
    ]);
    const settings = await tx.orgSettings.findFirstOrThrow({
      select: { proposalAcceptMarksWon: true },
    });
    const current = await this.version(tx, ctx, p, p.currentVersionId);
    const members = await this.lookups.memberRefs(tx, [
      p.createdBy,
      ...decisions.map((d) => d.recordedBy),
    ]);
    const deciders = await this.parties.refs(
      tx,
      ctx,
      decisions.map((d) => d.decidedByPersonId),
    );
    const editable =
      (EDITABLE_VERSION as readonly string[]).includes(current.status) ||
      (current.lockedAt !== null && (p.status === 'sent' || p.status === 'expired'));
    return {
      ...(row as ProposalRow),
      contactPerson: contact.get(p.contactPersonId ?? '') ?? null,
      totalBase: p.totalBase?.toFixed(2) ?? null,
      firstSentAt: p.firstSentAt?.toISOString() ?? null,
      decidedAt: p.decidedAt?.toISOString() ?? null,
      declineReasonId: p.declineReasonId,
      acceptedVersionId: p.acceptedVersionId,
      opportunityStatus: opportunity.status,
      acceptMarksWon: settings.proposalAcceptMarksWon,
      current,
      versions: versions.map((v) => ({
        id: v.id,
        versionNumber: v.versionNumber,
        status: v.status,
        total: v.total.toFixed(2),
        sentAt: v.sentAt?.toISOString() ?? null,
        createdAt: v.createdAt.toISOString(),
      })),
      decisions: decisions.map((d) => ({
        id: d.id,
        versionNumber: d.proposalVersion.versionNumber,
        decision: d.decision,
        decidedBy: deciders.get(d.decidedByPersonId ?? '') ?? null,
        decidedByName: d.decidedByName,
        decidedAt: isoDay(d.decidedAt) as string,
        evidence: d.evidence,
        reasonId: d.reasonId,
        comment: d.comment,
        recordedBy: members.get(d.recordedBy) ?? null,
        recordedAt: d.recordedAt.toISOString(),
      })),
      createdAt: p.createdAt.toISOString(),
      createdBy: members.get(p.createdBy ?? '') ?? null,
      can: {
        edit:
          this.access.allows(ctx, 'proposals.edit', p) &&
          editable &&
          (OPEN_STATUSES as readonly string[]).includes(p.status),
        delete: this.access.allows(ctx, 'proposals.delete', p) && p.firstSentAt === null,
        editPrices: this.access.has(ctx, 'proposals.edit_prices'),
        exceedDiscount: this.access.has(ctx, 'proposals.exceed_discount'),
        approve:
          current.status === 'pending_approval' &&
          this.access.has(ctx, 'proposals.approve') &&
          current.approvals.some(
            (a) =>
              a.status === 'pending' &&
              a.approver.id === ctx.memberId &&
              a.step === currentStep(current.approvals),
          ),
      },
    };
  }

  async version(
    tx: Tx,
    ctx: AccessContext,
    p: Proposal,
    versionId: string,
  ): Promise<ProposalVersionDto> {
    const v = await tx.proposalVersion.findFirst({
      where: { id: versionId, proposalId: p.id },
      include: {
        sections: { orderBy: [{ sort: 'asc' }, { id: 'asc' }] },
        lines: { orderBy: [{ sort: 'asc' }, { id: 'asc' }] },
        approvals: { orderBy: [{ step: 'asc' }, { requestedAt: 'asc' }] },
      },
    });
    if (!v) throw new AppError(ErrorCode.notFound);
    const members = await this.lookups.memberRefs(tx, [
      v.sentBy,
      ...v.approvals.flatMap((a) => [a.approverMemberId, a.requestedBy]),
    ]);
    const editable =
      (EDITABLE_VERSION as readonly string[]).includes(v.status) && v.lockedAt === null;
    let maxima = new Map<string, string | null>();
    let required: ProposalVersionDto['approvalRequired'] = [];
    if (editable && v.id === p.currentVersionId) {
      const evaluation = await this.evaluate(tx, ctx, p, v);
      maxima = evaluation.maxima;
      required = evaluation.required.map((r) => ({
        ruleId: r.rule.id,
        name: r.rule.name,
        reasons: r.reasons,
      }));
    }
    const approvals: ProposalApprovalDto[] = v.approvals.map((a) => ({
      id: a.id,
      ruleName: a.ruleName,
      step: a.step,
      approver: members.get(a.approverMemberId) ?? {
        id: a.approverMemberId,
        name: '',
        avatarUrl: null,
        isActive: false,
      },
      status: a.status,
      requestComment: a.requestComment,
      comment: a.comment,
      requestedBy: members.get(a.requestedBy) ?? null,
      requestedAt: a.requestedAt.toISOString(),
      decidedAt: a.decidedAt?.toISOString() ?? null,
    }));
    return {
      id: v.id,
      versionNumber: v.versionNumber,
      status: v.status,
      currency: v.currency,
      priceListId: v.priceListId,
      fxRateToBase: v.fxRateToBase?.toFixed(10) ?? null,
      validUntil: isoDay(v.validUntil) as string,
      templateId: v.templateId,
      locale: v.locale,
      pricingDate: isoDay(v.pricingDate) as string,
      intro: v.intro,
      terms: v.terms,
      notesToCustomer: v.notesToCustomer,
      globalDiscount: discountOf(v.globalDiscountType, v.globalDiscountValue),
      subtotal: v.subtotal.toFixed(2),
      discountTotal: v.discountTotal.toFixed(2),
      total: v.total.toFixed(2),
      totalBase: v.totalBase?.toFixed(2) ?? null,
      sections: v.sections.map((s) => ({ id: s.id, title: s.title, sort: s.sort })),
      lines: v.lines.map((l) => this.line(l, v.currency, maxima.get(l.id) ?? null)),
      approvalRequired: required,
      approvals,
      pdf: v.pdfFileId ? 'ready' : v.pdfRequestedAt ? 'pending' : 'none',
      sentAt: v.sentAt?.toISOString() ?? null,
      sentBy: members.get(v.sentBy ?? '') ?? null,
      lockedAt: v.lockedAt?.toISOString() ?? null,
      createdAt: v.createdAt.toISOString(),
      updatedAt: v.updatedAt.toISOString(),
    };
  }

  line(l: ProposalLine, currency: string, maxWithoutApprovalPct: string | null): ProposalLineDto {
    const decimals = currencyDecimals(currency);
    return {
      id: l.id,
      sectionId: l.sectionId,
      sort: l.sort,
      lineType: l.lineType,
      productId: l.productId,
      parentLineId: l.parentLineId,
      name: l.name,
      description: l.description,
      quantity: l.quantity.toFixed(4),
      unitLabel: l.unitLabel,
      listUnitPrice: l.listUnitPrice?.toFixed(4) ?? null,
      unitPrice: l.unitPrice.toFixed(4),
      discount: discountOf(l.discountType, l.discountValue),
      discountRuleId: l.discountRuleId,
      lineSubtotal: l.lineSubtotal.toFixed(decimals),
      lineTotal: l.lineTotal.toFixed(decimals),
      recurrence: l.recurrence,
      maxWithoutApprovalPct,
    };
  }

  /** Máximos de descuento por línea y reglas de aprobación que alcanzan a la versión. */
  async evaluate(
    tx: Tx,
    ctx: AccessContext,
    p: Proposal,
    v: ProposalVersion & { lines: ProposalLine[] },
  ) {
    const day = await this.today(tx);
    const snapshot = await this.pricing.snapshot(tx, day);
    const party = await tx.party.findFirstOrThrow({
      where: { id: p.partyId },
      select: { segmentId: true },
    });
    const maxima = await this.maxima(tx, snapshot, v, p.partyId, party.segmentId);
    const decimals = currencyDecimals(v.currency);
    const totals: Totals = {
      lines: v.lines.map((l) => {
        const t = lineTotals(
          {
            lineType: l.lineType,
            quantity: l.quantity.toFixed(4),
            unitPrice: l.unitPrice.toFixed(4),
            discount: discountOf(l.discountType, l.discountValue),
          },
          decimals,
        );
        return t;
      }),
      subtotal: v.subtotal.toFixed(2),
      discountTotal: v.discountTotal.toFixed(2),
      lineDiscounts: '0',
      globalDiscount: '0',
      globalDiscountPct: globalPct(v),
      total: v.total.toFixed(2),
    };
    const facts = approvalFacts(
      v.lines.map((l) => ({
        lineType: l.lineType,
        maxWithoutApprovalPct: maxima.get(l.id) ?? null,
      })),
      totals,
      v.totalBase?.toFixed(2) ?? null,
      this.access.allows(ctx, 'proposals.exceed_discount', p),
    );
    return { maxima, required: this.approvals.required(await this.approvals.rules(tx), facts) };
  }

  /** Máximo sin aprobación de las reglas de descuento de cada línea de catálogo. */
  async maxima(
    tx: Tx,
    snapshot: PricingSnapshot,
    v: ProposalVersion & { lines: ProposalLine[] },
    partyId: string,
    segmentId: string | null,
  ): Promise<Map<string, string | null>> {
    const ids = [...new Set(v.lines.flatMap((l) => (l.productId ? [l.productId] : [])))];
    const products = ids.length
      ? await tx.product.findMany({
          where: { id: { in: ids } },
          select: { id: true, categoryId: true },
        })
      : [];
    const out = new Map<string, string | null>();
    for (const l of v.lines) {
      if (!l.productId || l.lineType === 'bundle_component') continue;
      const product = products.find((x) => x.id === l.productId);
      const s = suggestDiscount(
        snapshot.rules,
        {
          day: snapshot.day,
          productId: l.productId,
          categoryIds: product?.categoryId
            ? (snapshot.categoryChain.get(product.categoryId) ?? [])
            : [],
          priceListId: v.priceListId,
          partyId,
          segmentId,
        },
        '0',
        2,
      );
      out.set(l.id, s.maxWithoutApprovalPct);
    }
    return out;
  }

  /** Datos del documento: lo usan la vista previa y el PDF. */
  async renderModel(tx: Tx, p: Proposal, versionId: string): Promise<RenderModel> {
    const v = (await tx.proposalVersion.findFirstOrThrow({
      where: { id: versionId, proposalId: p.id },
      include: {
        sections: { orderBy: [{ sort: 'asc' }, { id: 'asc' }] },
        lines: { orderBy: [{ sort: 'asc' }, { id: 'asc' }] },
        template: true,
      },
    })) as VersionWithContent & { template: Prisma.ProposalTemplateGetPayload<object> | null };
    const template =
      v.template ?? (await tx.proposalTemplate.findFirst({ where: { isDefault: true } }));
    const [party, contact, owner, branding] = await Promise.all([
      tx.party.findFirstOrThrow({ where: { id: p.partyId }, select: { displayName: true } }),
      p.contactPersonId
        ? tx.party.findFirst({ where: { id: p.contactPersonId }, select: { displayName: true } })
        : Promise.resolve(null),
      tx.member.findFirstOrThrow({ where: { id: p.ownerId }, select: { displayName: true } }),
      this.branding.resolve(tx, template),
    ]);
    const decimals = currencyDecimals(v.currency);
    const lineDiscounts = v.lines
      .filter((l) => l.lineType !== 'bundle_component')
      .reduce((s, l) => s + Number(l.lineSubtotal) - Number(l.lineTotal), 0);
    const net = v.lines
      .filter((l) => l.lineType !== 'bundle_component')
      .reduce((s, l) => s + Number(l.lineTotal), 0);
    const locale = (v.locale === 'en' ? 'en' : 'es') as Locale;
    return {
      locale,
      number: p.number,
      title: p.title,
      versionNumber: v.versionNumber,
      issuedOn: v.sentAt ? (isoDay(v.sentAt) as string) : await this.today(tx),
      validUntil: isoDay(v.validUntil) as string,
      currency: v.currency,
      customerName: party.displayName,
      contactName: contact?.displayName ?? null,
      ownerName: owner.displayName,
      intro: v.intro,
      terms: v.terms,
      notes: v.notesToCustomer,
      sections: v.sections.map((s) => ({ id: s.id, title: s.title })),
      lines: v.lines.map((l) => ({
        id: l.id,
        sectionId: l.sectionId,
        lineType: l.lineType,
        parentLineId: l.parentLineId,
        name: l.name,
        description: l.description,
        quantity: l.quantity.toFixed(4),
        unitLabel: l.unitLabel,
        unitPrice: l.unitPrice.toFixed(4),
        discountLabel:
          l.discountType === 'percent' && l.discountValue
            ? `${Number(l.discountValue.toFixed(2))} %`
            : l.discountType === 'amount' && l.discountValue && !l.discountValue.isZero()
              ? new Intl.NumberFormat(locale, { style: 'currency', currency: v.currency }).format(
                  Number(l.discountValue),
                )
              : null,
        lineTotal: l.lineTotal.toFixed(decimals),
      })),
      subtotal: v.subtotal.toFixed(decimals),
      lineDiscounts: lineDiscounts.toFixed(decimals),
      globalDiscount: Math.max(net - Number(v.total), 0).toFixed(decimals),
      total: v.total.toFixed(decimals),
      blocks: ((template?.layout as { blocks?: TemplateBlock[] } | null)?.blocks ??
        DEFAULT_BLOCKS) as TemplateBlock[],
      branding,
      pageSize: template?.pageSize === 'Letter' ? 'Letter' : 'A4',
      draft: v.lockedAt === null,
    };
  }
}

/** Paso en curso: el menor con aprobaciones pendientes. */
export function currentStep(approvals: { step: number; status: string }[]): number | null {
  const pending = approvals.filter((a) => a.status === 'pending').map((a) => a.step);
  return pending.length ? Math.min(...pending) : null;
}

function globalPct(v: ProposalVersion & { lines: ProposalLine[] }): string {
  const net = v.lines
    .filter((l) => l.lineType !== 'bundle_component')
    .reduce((s, l) => s + Number(l.lineTotal), 0);
  if (net <= 0) return '0.00';
  return (((net - Number(v.total)) / net) * 100).toFixed(2);
}
