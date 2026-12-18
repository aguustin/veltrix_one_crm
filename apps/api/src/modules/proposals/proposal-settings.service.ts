import { Injectable } from '@nestjs/common';
import {
  ErrorCode,
  type ApprovalRuleDto,
  type Branding,
  type CreateApprovalRule,
  type CreateProposalTemplate,
  type CreateTermsTemplate,
  type ProposalSettings,
  type ProposalTemplateDto,
  type TemplateBlock,
  type TermsTemplateDto,
  type UpdateApprovalRule,
  type UpdateProposalSettings,
  type UpdateProposalTemplate,
  type UpdateTermsTemplate,
} from '@crm/contracts';
import type { Prisma, ProposalTemplate, TermsTemplate } from '@crm/db';
import { newId } from '@crm/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { AuditService } from '../audit/audit.service';
import { invalid } from '../customers/party-writer';
import { DEFAULT_BLOCKS, ProposalReader } from './proposal-reader';
import { renderProposal } from './proposal-render';

const DEFAULT_TERMS = {
  es: 'Precios sin impuestos.\nValidez según la fecha indicada en la propuesta.',
  en: 'Prices exclude taxes.\nValid until the date stated in this proposal.',
};

/**
 * Plantillas iniciales: también las crea la migración de E6 para las organizaciones existentes.
 * D42: las condiciones aclaran que los precios no incluyen impuestos.
 */
export async function ensureProposalTemplates(tx: Tx): Promise<void> {
  if ((await tx.proposalTemplate.count()) > 0) return;
  const organizationId = currentOrganizationId();
  const termsId = newId();
  await tx.termsTemplate.create({
    data: {
      id: termsId,
      organizationId,
      name: 'Condiciones generales',
      body: DEFAULT_TERMS,
      isDefault: true,
    },
  });
  await tx.proposalTemplate.create({
    data: {
      id: newId(),
      organizationId,
      name: 'Estándar',
      layout: { blocks: DEFAULT_BLOCKS } as unknown as Prisma.InputJsonObject,
      branding: { primaryColor: '#3D3DF5', accentColor: '#111827' },
      defaultTermsTemplateId: termsId,
      isDefault: true,
    },
  });
}

/** Configuración › Propuestas: plantillas, condiciones, reglas de aprobación y numeración. */
@Injectable()
export class ProposalSettingsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly reader: ProposalReader,
    private readonly audit: AuditService,
  ) {}

  // ── Numeración y validez (D08) ───────────────────────────────
  settings(): Promise<ProposalSettings> {
    return this.tenantDb.run((tx) => this.settingsOf(tx));
  }

  update(input: UpdateProposalSettings): Promise<ProposalSettings> {
    return this.tenantDb.run(async (tx) => {
      const s = await tx.orgSettings.findFirstOrThrow();
      if (s.version !== input.version) throw new AppError(ErrorCode.versionConflict);
      await tx.orgSettings.update({
        where: { organizationId: s.organizationId },
        data: {
          ...(input.numberPrefix ? { proposalNumberPrefix: input.numberPrefix.toUpperCase() } : {}),
          ...(input.validityDays ? { proposalValidityDays: input.validityDays } : {}),
          ...(input.acceptMarksWon !== undefined
            ? { proposalAcceptMarksWon: input.acceptMarksWon }
            : {}),
          version: { increment: 1 },
        },
      });
      await this.record(tx, 'settings.proposals_updated', 'organization', s.organizationId, {
        numberPrefix: input.numberPrefix ?? null,
        validityDays: input.validityDays ?? null,
        acceptMarksWon: input.acceptMarksWon ?? null,
      });
      return this.settingsOf(tx);
    });
  }

  private async settingsOf(tx: Tx): Promise<ProposalSettings> {
    const s = await tx.orgSettings.findFirstOrThrow();
    const year = Number((await this.reader.today(tx)).slice(0, 4));
    const seq = await tx.orgSequence.findFirst({ where: { key: 'proposal_number', period: year } });
    return {
      numberPrefix: s.proposalNumberPrefix,
      validityDays: s.proposalValidityDays,
      acceptMarksWon: s.proposalAcceptMarksWon,
      nextNumber: `${s.proposalNumberPrefix}-${year}-${String(seq?.nextValue ?? 1).padStart(4, '0')}`,
      version: s.version,
    };
  }

  // ── Plantillas de propuesta ──────────────────────────────────
  templates(): Promise<{ items: ProposalTemplateDto[] }> {
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.proposalTemplate.findMany({
        orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
      });
      return { items: rows.map(templateDto) };
    });
  }

  createTemplate(input: CreateProposalTemplate): Promise<ProposalTemplateDto> {
    return this.tenantDb.run(async (tx) => {
      if (input.defaultTermsTemplateId) await this.assertTerms(tx, input.defaultTermsTemplateId);
      if (input.isDefault)
        await tx.proposalTemplate.updateMany({
          where: { isDefault: true },
          data: { isDefault: false },
        });
      const id = newId();
      const row = await tx.proposalTemplate.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          name: input.name,
          layout: { blocks: input.blocks } as unknown as Prisma.InputJsonObject,
          branding: (input.branding ?? {}) as Prisma.InputJsonObject,
          pageSize: input.pageSize ?? 'A4',
          defaultTermsTemplateId: input.defaultTermsTemplateId ?? null,
          isDefault: input.isDefault ?? false,
        },
      });
      await this.record(tx, 'settings.proposal_template_created', 'proposal_template', id, {
        name: input.name,
      });
      return templateDto(row);
    });
  }

  updateTemplate(
    id: string,
    { version, archived, ...input }: UpdateProposalTemplate,
  ): Promise<ProposalTemplateDto> {
    return this.tenantDb.run(async (tx) => {
      const t = await tx.proposalTemplate.findFirst({ where: { id } });
      if (!t) throw new AppError(ErrorCode.notFound);
      if (t.version !== version) throw new AppError(ErrorCode.versionConflict);
      if (input.defaultTermsTemplateId) await this.assertTerms(tx, input.defaultTermsTemplateId);
      if (archived && (t.isDefault || input.isDefault)) throw invalid('archived', 'default');
      if (input.isDefault && !t.isDefault) {
        await tx.proposalTemplate.updateMany({
          where: { isDefault: true },
          data: { isDefault: false },
        });
      }
      const row = await tx.proposalTemplate.update({
        where: { id },
        data: {
          ...(input.name ? { name: input.name } : {}),
          ...(input.blocks
            ? { layout: { blocks: input.blocks } as unknown as Prisma.InputJsonObject }
            : {}),
          ...(input.branding ? { branding: input.branding as Prisma.InputJsonObject } : {}),
          ...(input.pageSize ? { pageSize: input.pageSize } : {}),
          ...(input.defaultTermsTemplateId !== undefined
            ? { defaultTermsTemplateId: input.defaultTermsTemplateId }
            : {}),
          ...(input.isDefault ? { isDefault: true, archivedAt: null } : {}),
          ...(archived !== undefined ? { archivedAt: archived ? new Date() : null } : {}),
          version: { increment: 1 },
        },
      });
      await this.record(tx, 'settings.proposal_template_updated', 'proposal_template', id, {
        name: row.name,
      });
      return templateDto(row);
    });
  }

  /** Vista previa de una plantilla con datos de ejemplo (editor de bloques). */
  preview(input: {
    blocks: TemplateBlock[];
    branding: Branding;
    pageSize: 'A4' | 'Letter';
    locale: 'es' | 'en';
  }): string {
    const sample = input.locale === 'en' ? SAMPLE.en : SAMPLE.es;
    return renderProposal({
      locale: input.locale,
      number: 'PRO-2026-0001',
      title: sample.title,
      versionNumber: 1,
      issuedOn: '2026-12-18',
      validUntil: '2027-01-17',
      currency: 'USD',
      customerName: sample.customer,
      contactName: sample.contact,
      ownerName: sample.owner,
      intro: sample.intro,
      terms: input.locale === 'en' ? DEFAULT_TERMS.en : DEFAULT_TERMS.es,
      notes: sample.notes,
      sections: [{ id: 's1', title: sample.section }],
      lines: [
        {
          id: 'l1',
          sectionId: 's1',
          lineType: 'product',
          parentLineId: null,
          name: sample.line1,
          description: sample.line1Desc,
          quantity: '2',
          unitLabel: sample.unit,
          unitPrice: '1200',
          discountLabel: '10 %',
          lineTotal: '2160.00',
        },
        {
          id: 'l2',
          sectionId: 's1',
          lineType: 'custom',
          parentLineId: null,
          name: sample.line2,
          description: null,
          quantity: '1',
          unitLabel: null,
          unitPrice: '500',
          discountLabel: null,
          lineTotal: '500.00',
        },
      ],
      subtotal: '2900.00',
      lineDiscounts: '240.00',
      globalDiscount: '0.00',
      total: '2660.00',
      blocks: input.blocks,
      branding: {
        companyName: input.branding.companyName ?? sample.company,
        logoDataUrl: input.branding.logoDataUrl ?? null,
        primaryColor: input.branding.primaryColor,
        accentColor: input.branding.accentColor,
        font: input.branding.font,
      },
      pageSize: input.pageSize,
      draft: false,
    });
  }

  // ── Condiciones comerciales ──────────────────────────────────
  terms(): Promise<{ items: TermsTemplateDto[] }> {
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.termsTemplate.findMany({
        orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
      });
      return { items: rows.map(termsDto) };
    });
  }

  createTerms(input: CreateTermsTemplate): Promise<TermsTemplateDto> {
    return this.tenantDb.run(async (tx) => {
      if (input.isDefault)
        await tx.termsTemplate.updateMany({
          where: { isDefault: true },
          data: { isDefault: false },
        });
      const id = newId();
      const row = await tx.termsTemplate.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          name: input.name,
          body: input.body,
          isDefault: input.isDefault ?? false,
        },
      });
      await this.record(tx, 'settings.terms_template_created', 'terms_template', id, {
        name: input.name,
      });
      return termsDto(row);
    });
  }

  updateTerms(
    id: string,
    { version, archived, ...input }: UpdateTermsTemplate,
  ): Promise<TermsTemplateDto> {
    return this.tenantDb.run(async (tx) => {
      const t = await tx.termsTemplate.findFirst({ where: { id } });
      if (!t) throw new AppError(ErrorCode.notFound);
      if (t.version !== version) throw new AppError(ErrorCode.versionConflict);
      if (archived && (t.isDefault || input.isDefault)) throw invalid('archived', 'default');
      if (input.isDefault && !t.isDefault) {
        await tx.termsTemplate.updateMany({
          where: { isDefault: true },
          data: { isDefault: false },
        });
      }
      const row = await tx.termsTemplate.update({
        where: { id },
        data: {
          ...(input.name ? { name: input.name } : {}),
          ...(input.body ? { body: input.body } : {}),
          ...(input.isDefault ? { isDefault: true, archivedAt: null } : {}),
          ...(archived !== undefined ? { archivedAt: archived ? new Date() : null } : {}),
          version: { increment: 1 },
        },
      });
      await this.record(tx, 'settings.terms_template_updated', 'terms_template', id, {
        name: row.name,
      });
      return termsDto(row);
    });
  }

  // ── Reglas de aprobación ─────────────────────────────────────
  rules(): Promise<{ items: ApprovalRuleDto[] }> {
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.approvalRule.findMany({ orderBy: [{ sort: 'asc' }, { id: 'asc' }] });
      return {
        items: rows.map((r) => ({
          id: r.id,
          name: r.name,
          conditions: r.conditions as ApprovalRuleDto['conditions'],
          approverType: r.approverType,
          approverRef: r.approverRef,
          sort: r.sort,
          isActive: r.isActive,
          version: r.version,
        })),
      };
    });
  }

  createRule(input: CreateApprovalRule): Promise<{ id: string }> {
    return this.tenantDb.run(async (tx) => {
      await this.assertApprover(tx, input.approverType, input.approverRef ?? null);
      const id = newId();
      await tx.approvalRule.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          name: input.name,
          conditions: input.conditions as Prisma.InputJsonObject,
          approverType: input.approverType,
          approverRef: needsRef(input.approverType) ? (input.approverRef ?? null) : null,
          sort: await tx.approvalRule.count(),
          isActive: input.isActive ?? true,
        },
      });
      await this.record(tx, 'settings.approval_rule_created', 'approval_rule', id, {
        name: input.name,
      });
      return { id };
    });
  }

  updateRule(id: string, { version, ...input }: UpdateApprovalRule): Promise<void> {
    return this.tenantDb.run(async (tx) => {
      const r = await tx.approvalRule.findFirst({ where: { id } });
      if (!r) throw new AppError(ErrorCode.notFound);
      if (r.version !== version) throw new AppError(ErrorCode.versionConflict);
      const approverType = input.approverType ?? r.approverType;
      const approverRef = needsRef(approverType)
        ? input.approverRef === undefined
          ? r.approverRef
          : input.approverRef
        : null;
      await this.assertApprover(tx, approverType, approverRef);
      await tx.approvalRule.update({
        where: { id },
        data: {
          ...(input.name ? { name: input.name } : {}),
          ...(input.conditions ? { conditions: input.conditions as Prisma.InputJsonObject } : {}),
          approverType,
          approverRef,
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          version: { increment: 1 },
        },
      });
      await this.record(tx, 'settings.approval_rule_updated', 'approval_rule', id, {
        name: input.name ?? r.name,
      });
    });
  }

  reorderRules(ids: string[]): Promise<void> {
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.approvalRule.findMany({ select: { id: true } });
      if (rows.length !== ids.length || rows.some((r) => !ids.includes(r.id)))
        throw invalid('ids', 'mismatch');
      for (const [sort, id] of ids.entries()) {
        await tx.approvalRule.update({ where: { id }, data: { sort, version: { increment: 1 } } });
      }
    });
  }

  /** Las aprobaciones ya registradas conservan el nombre de la regla. */
  deleteRule(id: string): Promise<void> {
    return this.tenantDb.run(async (tx) => {
      const r = await tx.approvalRule.findFirst({ where: { id } });
      if (!r) throw new AppError(ErrorCode.notFound);
      const pending = await tx.proposalApproval.count({
        where: { approvalRuleId: id, status: 'pending' },
      });
      if (pending > 0)
        throw new AppError(ErrorCode.conflict, undefined, [{ path: 'id', code: 'in_use' }]);
      await tx.approvalRule.delete({ where: { id } });
      await this.record(tx, 'settings.approval_rule_deleted', 'approval_rule', id, {
        name: r.name,
      });
    });
  }

  // ── Internos ─────────────────────────────────────────────────
  private async assertApprover(tx: Tx, type: string, ref: string | null): Promise<void> {
    if (!needsRef(type)) return;
    if (!ref) throw invalid('approverRef', 'required');
    const found =
      type === 'member'
        ? await tx.member.count({ where: { id: ref, status: 'active' } })
        : await tx.role.count({ where: { id: ref } });
    if (found === 0) throw invalid('approverRef', 'not_found');
  }

  private async assertTerms(tx: Tx, id: string): Promise<void> {
    if ((await tx.termsTemplate.count({ where: { id } })) === 0)
      throw invalid('defaultTermsTemplateId', 'not_found');
  }

  private record(
    tx: Tx,
    action: string,
    entityType: string,
    entityId: string,
    context: Record<string, unknown>,
  ) {
    return this.audit.record(tx, {
      category: 'administration',
      action,
      entityType,
      entityId,
      context: context as Prisma.InputJsonObject,
    });
  }
}

const needsRef = (type: string) => type === 'member' || type === 'role';

function templateDto(t: ProposalTemplate): ProposalTemplateDto {
  const b = (t.branding ?? {}) as Partial<Branding>;
  return {
    id: t.id,
    name: t.name,
    blocks: ((t.layout as { blocks?: TemplateBlock[] } | null)?.blocks ??
      DEFAULT_BLOCKS) as TemplateBlock[],
    branding: {
      logoDataUrl: b.logoDataUrl ?? null,
      companyName: b.companyName ?? null,
      primaryColor: b.primaryColor ?? '#3D3DF5',
      accentColor: b.accentColor ?? '#111827',
      font: b.font ?? 'sans',
    },
    pageSize: t.pageSize === 'Letter' ? 'Letter' : 'A4',
    defaultTermsTemplateId: t.defaultTermsTemplateId,
    isDefault: t.isDefault,
    archived: t.archivedAt !== null,
    version: t.version,
  };
}

function termsDto(t: TermsTemplate): TermsTemplateDto {
  return {
    id: t.id,
    name: t.name,
    body: t.body as TermsTemplateDto['body'],
    isDefault: t.isDefault,
    archived: t.archivedAt !== null,
    version: t.version,
  };
}

const SAMPLE = {
  es: {
    title: 'Implementación del sistema de gestión',
    customer: 'Cliente de ejemplo S.A.',
    contact: 'Laura Pérez',
    owner: 'Responsable comercial',
    company: 'Tu empresa',
    intro: 'Gracias por la oportunidad. Esta es nuestra propuesta según lo conversado.',
    notes: 'Quedamos a disposición para cualquier consulta.',
    section: 'Implementación',
    line1: 'Licencia anual',
    line1Desc: 'Incluye soporte estándar.',
    line2: 'Capacitación inicial',
    unit: 'u.',
  },
  en: {
    title: 'Management system implementation',
    customer: 'Sample Customer Inc.',
    contact: 'Laura Perez',
    owner: 'Account executive',
    company: 'Your company',
    intro: 'Thank you for the opportunity. Here is our proposal as discussed.',
    notes: 'We remain available for any questions.',
    section: 'Implementation',
    line1: 'Annual license',
    line1Desc: 'Includes standard support.',
    line2: 'Initial training',
    unit: 'pcs',
  },
};
