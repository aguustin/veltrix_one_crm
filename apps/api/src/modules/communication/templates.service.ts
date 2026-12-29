import { Injectable } from '@nestjs/common';
import {
  ErrorCode,
  type CreateEmailTemplate,
  type EmailTemplateDto,
  type EmailTemplateQuery,
  type MemberRef,
  type RenderedTemplate,
  type RenderTemplate,
  type RichTextNode,
  type TemplateContext,
  type TemplateVariable,
  type UpdateEmailTemplate,
} from '@crm/contracts';
import type { EmailTemplate, Prisma } from '@crm/db';
import { formatDate, formatMoney } from '@crm/i18n';
import { newId, normalizeText } from '@crm/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import type { AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { PartyAccess } from '../customers/party-access';
import { LookupsService } from '../customization/lookups.service';
import { LeadAccess } from '../leads/lead-access';
import { ProposalAccess } from '../proposals/proposal-access';
import { OpportunityAccess } from '../sales/opportunity-access';
import { applyVariables } from './email-html';
import { EmailAccess } from './email-access';

type Values = Partial<Record<TemplateVariable, string | null>>;

const invalid = (path: string, code: string) =>
  new AppError(ErrorCode.validationFailed, undefined, [{ path, code }]);

/**
 * Plantillas de correo (E10): personales o compartidas con un equipo o toda la organización. Las
 * compartidas las administra quien tiene `settings.communication.manage`.
 */
type Variants = Partial<Record<'es' | 'en', { subject: string; body: unknown }>>;

/** La versión del otro idioma; la del idioma principal se descarta (ya es el cuerpo). */
const variantsOf = (locale: string, variants: Variants | undefined): Prisma.InputJsonObject =>
  Object.fromEntries(
    Object.entries(variants ?? {}).filter(([k, v]) => k !== locale && v),
  ) as Prisma.InputJsonObject;

@Injectable()
export class TemplatesService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: EmailAccess,
    private readonly parties: PartyAccess,
    private readonly leads: LeadAccess,
    private readonly opportunities: OpportunityAccess,
    private readonly proposals: ProposalAccess,
    private readonly lookups: LookupsService,
    private readonly audit: AuditService,
  ) {}

  private visibleWhere(ctx: AccessContext): Prisma.EmailTemplateWhereInput {
    return {
      OR: [
        { visibility: 'org' },
        { visibility: 'private', ownerId: ctx.memberId },
        { visibility: 'team', teamId: { in: [...ctx.teamIds] } },
        // Quien administra las compartidas ve todas las de equipo.
        ...(this.access.has(ctx, 'settings.communication.manage')
          ? [{ visibility: 'team' as const }]
          : []),
      ],
    };
  }

  private canEdit(ctx: AccessContext, t: Pick<EmailTemplate, 'visibility' | 'ownerId'>): boolean {
    return t.visibility === 'private'
      ? t.ownerId === ctx.memberId
      : this.access.has(ctx, 'settings.communication.manage');
  }

  private assertSend(ctx: AccessContext): void {
    if (!this.access.has(ctx, 'communication.send')) throw new AppError(ErrorCode.forbidden);
  }

  list(query: EmailTemplateQuery): Promise<{ items: EmailTemplateDto[] }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      if (!this.access.has(ctx, 'communication.view')) throw new AppError(ErrorCode.forbidden);
      const rows = await tx.emailTemplate.findMany({
        where: {
          AND: [
            this.visibleWhere(ctx),
            query.visibility ? { visibility: query.visibility } : {},
            query.locale ? { locale: query.locale } : {},
            query.q ? { nameKey: { contains: normalizeText(query.q) } } : {},
          ],
        },
        orderBy: [{ nameKey: 'asc' }, { id: 'asc' }],
        take: 500,
      });
      return { items: await this.toDto(tx, ctx, rows) };
    });
  }

  get(id: string): Promise<EmailTemplateDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const t = await this.load(tx, ctx, id);
      return (await this.toDto(tx, ctx, [t]))[0] as EmailTemplateDto;
    });
  }

  create(input: CreateEmailTemplate): Promise<EmailTemplateDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      this.assertSend(ctx);
      if (!this.canEdit(ctx, { visibility: input.visibility, ownerId: ctx.memberId })) {
        throw new AppError(ErrorCode.forbidden);
      }
      if (input.teamId) await this.assertTeam(tx, input.teamId);
      const t = await tx.emailTemplate.create({
        data: {
          id: newId(),
          organizationId: currentOrganizationId(),
          name: input.name,
          nameKey: normalizeText(input.name).slice(0, 120),
          category: input.category ?? null,
          locale: input.locale,
          subject: input.subject,
          body: input.body as unknown as Prisma.InputJsonValue,
          variants: variantsOf(input.locale, input.variants),
          visibility: input.visibility,
          teamId: input.visibility === 'team' ? (input.teamId ?? null) : null,
          ownerId: ctx.memberId,
          updatedBy: ctx.memberId,
        },
      });
      await this.record(tx, 'email_template.created', t);
      return (await this.toDto(tx, ctx, [t]))[0] as EmailTemplateDto;
    });
  }

  update(id: string, input: UpdateEmailTemplate): Promise<EmailTemplateDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const t = await this.load(tx, ctx, id, true);
      if (t.version !== input.version) throw new AppError(ErrorCode.versionConflict);
      const visibility = input.visibility ?? t.visibility;
      if (!this.canEdit(ctx, t) || !this.canEdit(ctx, { visibility, ownerId: t.ownerId })) {
        throw new AppError(ErrorCode.forbidden);
      }
      const teamId = visibility === 'team' ? (input.teamId ?? t.teamId) : null;
      if (visibility === 'team' && !teamId) throw invalid('teamId', 'required');
      if (teamId && teamId !== t.teamId) await this.assertTeam(tx, teamId);
      const updated = await tx.emailTemplate.update({
        where: { id },
        data: {
          ...(input.name !== undefined
            ? { name: input.name, nameKey: normalizeText(input.name).slice(0, 120) }
            : {}),
          ...(input.category !== undefined ? { category: input.category ?? null } : {}),
          ...(input.locale !== undefined ? { locale: input.locale } : {}),
          ...(input.subject !== undefined ? { subject: input.subject } : {}),
          ...(input.body !== undefined
            ? { body: input.body as unknown as Prisma.InputJsonValue }
            : {}),
          ...(input.variants !== undefined || input.locale !== undefined
            ? {
                variants: variantsOf(
                  input.locale ?? t.locale,
                  input.variants ?? (t.variants as Variants),
                ),
              }
            : {}),
          visibility,
          teamId,
          updatedBy: ctx.memberId,
          version: { increment: 1 },
        },
      });
      await this.record(tx, 'email_template.updated', updated);
      return (await this.toDto(tx, ctx, [updated]))[0] as EmailTemplateDto;
    });
  }

  delete(id: string): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const t = await this.load(tx, ctx, id, true);
      if (!this.canEdit(ctx, t)) throw new AppError(ErrorCode.forbidden);
      // Los mensajes que la usaron conservan su contenido (template_id queda en null).
      await tx.emailTemplate.delete({ where: { id } });
      await this.record(tx, 'email_template.deleted', t);
    });
  }

  /** Vista previa o inserción en el redactor: reemplaza las variables con un registro real. */
  render(input: RenderTemplate): Promise<RenderedTemplate> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      if (!this.access.has(ctx, 'communication.view')) throw new AppError(ErrorCode.forbidden);
      return this.renderIn(tx, ctx, input);
    });
  }

  /** También lo usan las automatizaciones y secuencias (E11), con el acceso de quien envía. */
  async renderIn(
    tx: Tx,
    ctx: AccessContext,
    input: Pick<RenderTemplate, 'templateId' | 'subject' | 'body' | 'context'>,
  ): Promise<RenderedTemplate> {
    let subject = input.subject ?? '';
    let body = input.body as RichTextNode | null | undefined;
    let locale = 'es';
    if (input.templateId) {
      const t = await this.load(tx, ctx, input.templateId);
      subject = t.subject;
      body = t.body as unknown as RichTextNode;
      locale = t.locale;
      // E13: si el cliente tiene idioma preferido y la plantilla lo incluye, se usa esa versión.
      const wanted = await this.clientLocale(tx, ctx, input.context);
      const variant = wanted && wanted !== t.locale ? (t.variants as Variants)[wanted] : undefined;
      if (variant) {
        subject = variant.subject;
        body = variant.body as RichTextNode;
        locale = wanted as string;
      }
    }
    const values = await this.values(tx, ctx, input.context, locale);
    const applied = applyVariables(subject, body ?? { type: 'doc', content: [] }, values);
    return {
      subject: applied.value.subject,
      body: applied.value.body,
      missing: [...applied.missing].sort(),
      unknown: [...applied.unknown].sort(),
      locale,
    };
  }

  /**
   * Idioma preferido del cliente del contexto (docs/arquitectura.md §19): la persona, si no la
   * empresa de la oportunidad o del cliente. Sólo de registros que quien escribe puede ver.
   */
  private async clientLocale(
    tx: Tx,
    ctx: AccessContext,
    c: TemplateContext,
  ): Promise<'es' | 'en' | null> {
    const ids: string[] = [];
    if (c.personId) ids.push(c.personId);
    if (c.customerId) ids.push(c.customerId);
    if (c.opportunityId) {
      const o = await this.opportunities.load(tx, ctx, c.opportunityId);
      if (o.primaryContactId) ids.push(o.primaryContactId);
      ids.push(o.partyId);
    }
    if (c.proposalId) {
      const p = await this.proposals.load(tx, ctx, c.proposalId);
      if (p.contactPersonId) ids.push(p.contactPersonId);
      ids.push(p.partyId);
    }
    if (ids.length === 0) return null;
    const rows = await tx.party.findMany({
      where: { id: { in: ids }, deletedAt: null },
      select: { id: true, preferredLocale: true },
    });
    for (const id of ids) {
      const tag = rows.find((r) => r.id === id)?.preferredLocale?.split('-')[0];
      if (tag === 'es' || tag === 'en') return tag;
    }
    return null;
  }

  /** Valores de las variables para el contexto. Sólo de registros que quien escribe puede ver. */
  async values(tx: Tx, ctx: AccessContext, c: TemplateContext, locale: string): Promise<Values> {
    const settings = await tx.orgSettings.findFirstOrThrow({
      select: { timezone: true, defaultLocale: true },
    });
    // Formato regional de la organización si coincide con el idioma de la plantilla.
    const tag = settings.defaultLocale.split('-')[0] === locale ? settings.defaultLocale : locale;
    const member = await tx.member.findFirstOrThrow({
      where: { id: ctx.memberId },
      select: { displayName: true, email: true },
    });
    const org = await tx.organizationRef.findFirst({ select: { name: true } });
    const v: Values = {
      'usuario.nombre': member.displayName,
      'usuario.correo': member.email,
      'organizacion.nombre': org?.name ?? null,
    };

    let personId = c.personId ?? null;
    let companyId: string | null = null;
    let opportunityId = c.opportunityId ?? null;

    if (c.proposalId) {
      const p = await this.proposals.load(tx, ctx, c.proposalId);
      const version = p.currentVersionId
        ? await tx.proposalVersion.findFirst({ where: { id: p.currentVersionId } })
        : null;
      v['propuesta.numero'] = p.number;
      if (version) {
        v['propuesta.total'] = formatMoney(version.total.toFixed(2), version.currency, tag);
        v['propuesta.vencimiento'] = formatDate(version.validUntil, {
          locale: tag,
          timeZone: 'UTC',
        });
      }
      opportunityId ??= p.opportunityId;
      personId ??= p.contactPersonId;
    }
    if (opportunityId) {
      const o = await this.opportunities.load(tx, ctx, opportunityId);
      v['oportunidad.nombre'] = o.name;
      if (o.amount !== null && o.currency) {
        v['oportunidad.importe'] = formatMoney(o.amount.toFixed(2), o.currency, tag);
      }
      personId ??= o.primaryContactId;
      companyId = o.partyId;
    }
    if (c.customerId) {
      const { party } = await this.parties.load(tx, ctx, c.customerId);
      if (party.kind === 'person') personId ??= party.id;
      else companyId = party.id;
    }

    if (personId) {
      const person = await tx.person.findFirst({
        where: { partyId: personId, party: { deletedAt: null } },
        include: {
          party: { select: { ownerId: true, teamId: true, id: true, kind: true } },
          relationships: {
            where: { status: 'current' },
            orderBy: [{ isPrimaryCompany: 'desc' }, { createdAt: 'asc' }],
            take: 1,
          },
        },
      });
      const visible = person
        ? (await this.parties.refs(tx, ctx, [person.partyId])).get(person.partyId)
        : undefined;
      if (person && visible && !visible.restricted) {
        v['persona.nombre'] = person.firstName;
        v['persona.apellido'] = person.lastName;
        v['persona.nombre_completo'] = [person.firstName, person.lastName]
          .filter(Boolean)
          .join(' ');
        v['persona.cargo'] = person.relationships[0]?.jobTitle ?? person.jobTitle;
        // La empresa de la persona, si no la define la oportunidad o la ficha.
        if (!companyId) companyId = person.relationships[0]?.companyId ?? null;
      }
    }
    if (companyId) {
      const ref = (await this.parties.refs(tx, ctx, [companyId])).get(companyId);
      if (ref && !ref.restricted && ref.kind === 'company') v['empresa.nombre'] = ref.name;
    }
    if (c.leadId) {
      const lead = await this.leads.load(tx, ctx, c.leadId);
      v['persona.nombre'] ??= lead.firstName;
      v['persona.apellido'] ??= lead.lastName;
      v['persona.nombre_completo'] ??=
        [lead.firstName, lead.lastName].filter(Boolean).join(' ') || null;
      v['persona.cargo'] ??= lead.jobTitle;
      v['empresa.nombre'] ??= lead.companyName;
    }
    return v;
  }

  private async load(tx: Tx, ctx: AccessContext, id: string, lock = false) {
    if (lock) await tx.$queryRaw`SELECT id FROM email_template WHERE id = ${id}::uuid FOR UPDATE`;
    const t = await tx.emailTemplate.findFirst({
      where: { AND: [this.visibleWhere(ctx), { id }] },
    });
    if (!t) throw new AppError(ErrorCode.notFound);
    return t;
  }

  private async assertTeam(tx: Tx, teamId: string): Promise<void> {
    const team = await tx.team.findFirst({ where: { id: teamId, isActive: true } });
    if (!team) throw invalid('teamId', 'not_found');
  }

  private async toDto(
    tx: Tx,
    ctx: AccessContext,
    rows: EmailTemplate[],
  ): Promise<EmailTemplateDto[]> {
    const members = await this.lookups.memberRefs(
      tx,
      rows.map((r) => r.ownerId),
    );
    const teamIds = [...new Set(rows.flatMap((r) => (r.teamId ? [r.teamId] : [])))];
    const teams = new Map(
      teamIds.length
        ? (
            await tx.team.findMany({
              where: { id: { in: teamIds } },
              select: { id: true, name: true },
            })
          ).map((t) => [t.id, { id: t.id, name: String(t.name) }])
        : [],
    );
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      category: r.category,
      locale: r.locale,
      subject: r.subject,
      body: r.body as unknown as RichTextNode,
      variants: (r.variants ?? {}) as unknown as EmailTemplateDto['variants'],
      visibility: r.visibility,
      team: r.teamId ? (teams.get(r.teamId) ?? null) : null,
      owner: members.get(r.ownerId) as MemberRef,
      updatedAt: r.updatedAt.toISOString(),
      version: r.version,
      can: { edit: this.canEdit(ctx, r), delete: this.canEdit(ctx, r) },
    }));
  }

  private record(tx: Tx, action: string, t: EmailTemplate) {
    return this.audit.record(tx, {
      category: 'administration',
      action,
      entityType: 'email_template',
      entityId: t.id,
      context: { name: t.name, visibility: t.visibility },
    });
  }
}
