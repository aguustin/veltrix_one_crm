import { Inject, Injectable } from '@nestjs/common';
import { DomainEventType, ErrorCode, type DemoResult, type SectorTemplate } from '@crm/contracts';
import { newId, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { requestContext } from '../../core/context/request-context';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { Outbox } from '../../core/outbox/outbox';
import { AccessService, type AccessContext } from '../access/access.service';
import { ActivitiesService } from '../activities/activities.service';
import { AuditService } from '../audit/audit.service';
import { CustomersService } from '../customers/customers.service';
import { LeadsService } from '../leads/leads.service';
import { OpportunitiesService } from '../sales/opportunities.service';
import { GENERIC_DEALS, SECTOR_TEMPLATE_SPECS } from './sector-templates';
import { SectorTemplatesService } from './templates.service';

type Kind = 'party' | 'lead' | 'opportunity' | 'activity';
const DAY = 86_400_000;

/** Empresas y contactos ficticios; los dominios `.example` están reservados (RFC 2606). */
const COMPANIES = [
  {
    name: 'Andina Alimentos',
    domain: 'andina-alimentos.example',
    first: 'Lucía',
    last: 'Ferreyra',
  },
  { name: 'Grupo Litoral', domain: 'grupolitoral.example', first: 'Martín', last: 'Acosta' },
  { name: 'Nexo Logística', domain: 'nexologistica.example', first: 'Carla', last: 'Benítez' },
  { name: 'Clínica Veterinaria Sur', domain: 'vetsur.example', first: 'Diego', last: 'Molina' },
  { name: 'Estudio Arquitectura Norte', domain: 'arqnorte.example', first: 'Paula', last: 'Ríos' },
  { name: 'Textil Patagonia', domain: 'textilpatagonia.example', first: 'Javier', last: 'Sosa' },
];
const LEADS = [
  { first: 'Sofía', last: 'Herrera', company: 'Bodega Los Álamos', created: 1, status: 0 },
  { first: 'Tomás', last: 'Giménez', company: 'Farmacias del Centro', created: 3, status: 0 },
  { first: 'Valeria', last: 'Luna', company: 'Constructora Delta', created: 6, status: 0 },
  { first: 'Nicolás', last: 'Paz', company: 'Hotel Mirador', created: 9, status: 1 },
  { first: 'Camila', last: 'Ortiz', company: 'Colegio San Andrés', created: 14, status: 1 },
  { first: 'Federico', last: 'Vega', company: 'Distribuidora Oeste', created: 21, status: -1 },
];
/** `stage`: índice de etapa abierta; `won`/`lost` cierran en `close` días atrás. */
const DEALS: {
  company: number;
  amount: number;
  created: number;
  stage?: number;
  close: number;
  result?: 'won' | 'lost';
}[] = [
  { company: 0, amount: 4800, created: 10, stage: 0, close: -20 },
  { company: 1, amount: 12500, created: 25, stage: 1, close: -35 },
  { company: 2, amount: 8200, created: 40, stage: 2, close: -12 },
  { company: 3, amount: 15000, created: 55, stage: 3, close: -7 },
  { company: 4, amount: 6400, created: 8, stage: 1, close: -45 },
  { company: 5, amount: 9800, created: 70, close: 12, result: 'won' },
  { company: 2, amount: 5600, created: 95, close: 38, result: 'won' },
  { company: 3, amount: 21000, created: 130, close: 64, result: 'won' },
  { company: 4, amount: 7300, created: 60, close: 20, result: 'lost' },
  { company: 0, amount: 4100, created: 85, close: 50, result: 'lost' },
];
/** Importes pensados en dólares; se escalan para monedas de denominación alta. */
const SCALE: Record<string, number> = { ARS: 1000, CLP: 900, COP: 4000, PYG: 7000, UYU: 40 };

/**
 * Datos de demostración (docs/ux-ui.md §7.20): un conjunto coherente con la plantilla sectorial,
 * creado con los mismos servicios que la carga manual y marcado para eliminarlo en un paso.
 */
@Injectable()
export class DemoDataService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly customers: CustomersService,
    private readonly leads: LeadsService,
    private readonly opportunities: OpportunitiesService,
    private readonly activities: ActivitiesService,
    private readonly templates: SectorTemplatesService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  load(): Promise<DemoResult> {
    const batch = newId();
    // Los cambios de la carga quedan agrupados en la auditoría bajo `demo:<id>`.
    return requestContext.run(
      { ...requestContext.require(), requestId: `demo:${batch}` },
      async () => {
        // El contexto de acceso se asocia a cada request: se vuelve a preparar (desde la caché).
        const ctx = await this.access.prepare();
        return this.tenantDb.run(
          async (tx) => {
            const settings = await tx.orgSettings.findUniqueOrThrow({
              where: { organizationId: currentOrganizationId() },
            });
            if (settings.demoDataAt)
              throw new AppError(ErrorCode.conflict, undefined, [
                { path: 'demo', code: 'already_loaded' },
              ]);
            if (!settings.baseCurrency)
              throw new AppError(ErrorCode.conflict, undefined, [
                { path: 'baseCurrency', code: 'base_currency_required' },
              ]);
            const records = await this.create(tx, ctx, {
              template: settings.sectorTemplateKey as SectorTemplate | null,
              currency: settings.baseCurrency,
              timezone: settings.timezone,
            });
            await tx.orgSettings.update({
              where: { organizationId: currentOrganizationId() },
              data: { demoDataAt: this.clock.now() },
            });
            await this.audit.record(tx, {
              category: 'administration',
              action: 'onboarding.demo_loaded',
              entityType: 'settings',
              entityId: currentOrganizationId(),
              context: { records },
            });
            await this.changed(tx);
            return { records };
          },
          { timeoutMs: 120_000 },
        );
      },
    );
  }

  /**
   * Elimina definitivamente los registros de demostración y lo que cuelga de ellos (vínculos,
   * historial, recordatorios, notificaciones, entradas de actividad y de búsqueda). Nunca borra
   * un registro real: si alguno depende de un registro de demostración, no elimina nada.
   * La auditoría es append-only y conserva lo ocurrido.
   */
  remove(): Promise<DemoResult> {
    return this.tenantDb.run(
      async (tx) => {
        const rows = await tx.demoRecord.findMany();
        const ids = (kind: Kind) =>
          rows.filter((r) => r.entityType === kind).map((r) => r.entityId);
        const parties = ids('party');
        const leads = ids('lead');
        const opportunities = ids('opportunity');
        const activities = ids('activity');
        const all = rows.map((r) => r.entityId);
        if (await this.inUse(tx, parties, leads, opportunities)) {
          throw new AppError(ErrorCode.conflict, undefined, [
            { path: 'demo', code: 'demo_in_use' },
          ]);
        }
        const linked = {
          OR: [
            { partyId: { in: parties } },
            { leadId: { in: leads } },
            { opportunityId: { in: opportunities } },
          ],
        };
        const entries = await tx.timelineEntryLink.findMany({
          where: linked,
          select: { entryId: true },
        });
        const notes = await tx.noteLink.findMany({ where: linked, select: { noteId: true } });
        const files = await tx.fileLink.findMany({ where: linked, select: { fileId: true } });

        // Referencias cruzadas entre registros de demostración (conversión de leads).
        await tx.lead.updateMany({
          where: { id: { in: leads } },
          data: { convertedCompanyId: null, convertedPersonId: null, convertedOpportunityId: null },
        });
        await tx.party.updateMany({
          where: { id: { in: parties } },
          data: { sourceLeadId: null, mergedIntoId: null },
        });
        await tx.company.updateMany({
          where: { partyId: { in: parties } },
          data: { parentCompanyId: null },
        });
        await tx.activity.deleteMany({ where: { id: { in: activities } } });
        await tx.opportunity.deleteMany({ where: { id: { in: opportunities } } });
        await tx.lead.deleteMany({ where: { id: { in: leads } } });
        await tx.party.deleteMany({ where: { id: { in: parties } } });

        // Lo que quedó sin ningún vínculo pertenecía sólo a la demostración.
        await tx.timelineEntry.deleteMany({
          where: { id: { in: entries.map((e) => e.entryId) }, links: { none: {} } },
        });
        await tx.timelineEntry.deleteMany({
          where: { sourceType: 'activity', sourceId: { in: activities }, links: { none: {} } },
        });
        await tx.note.deleteMany({
          where: { id: { in: notes.map((n) => n.noteId) }, links: { none: {} } },
        });
        // Los archivos van a la papelera: su purga borra también el objeto almacenado.
        await tx.file.updateMany({
          where: { id: { in: files.map((f) => f.fileId) }, links: { none: {} }, deletedAt: null },
          data: { deletedAt: this.clock.now(), deletedBy: requestContext.get()?.memberId ?? null },
        });
        await tx.searchDocument.deleteMany({ where: { entityId: { in: all } } });
        await tx.externalReference.deleteMany({ where: { entityId: { in: all } } });
        await tx.duplicateCandidate.deleteMany({
          where: { OR: [{ recordAId: { in: all } }, { recordBId: { in: all } }] },
        });
        await tx.demoRecord.deleteMany();
        await tx.orgSettings.update({
          where: { organizationId: currentOrganizationId() },
          data: { demoDataAt: null },
        });
        await this.audit.record(tx, {
          category: 'administration',
          action: 'onboarding.demo_removed',
          entityType: 'settings',
          entityId: currentOrganizationId(),
          context: { records: rows.length },
        });
        await this.changed(tx);
        return { records: rows.length };
      },
      { timeoutMs: 120_000 },
    );
  }

  /** Registros reales que apuntan a registros de demostración y no deben perderse. */
  private async inUse(
    tx: Tx,
    parties: string[],
    leads: string[],
    opportunities: string[],
  ): Promise<boolean> {
    const counts = await Promise.all([
      tx.opportunity.count({
        where: {
          isDemo: false,
          OR: [
            { partyId: { in: parties } },
            { primaryContactId: { in: parties } },
            { sourceLeadId: { in: leads } },
          ],
        },
      }),
      tx.proposal.count({
        where: {
          OR: [
            { partyId: { in: parties } },
            { contactPersonId: { in: parties } },
            { opportunityId: { in: opportunities } },
          ],
        },
      }),
      tx.party.count({
        where: {
          isDemo: false,
          OR: [{ sourceLeadId: { in: leads } }, { mergedIntoId: { in: parties } }],
        },
      }),
      tx.company.count({
        where: { party: { isDemo: false }, parentCompanyId: { in: parties } },
      }),
      tx.lead.count({
        where: {
          isDemo: false,
          OR: [
            { convertedCompanyId: { in: parties } },
            { convertedPersonId: { in: parties } },
            { convertedOpportunityId: { in: opportunities } },
          ],
        },
      }),
    ]);
    return counts.some((c) => c > 0);
  }

  private async create(
    tx: Tx,
    ctx: AccessContext,
    org: { template: SectorTemplate | null; currency: string; timezone: string },
  ): Promise<number> {
    const now = this.clock.now().getTime();
    const ago = (days: number) => new Date(now - days * DAY);
    const day = (days: number) => ago(days).toISOString().slice(0, 10);
    const created: { kind: Kind; id: string; createdAt?: Date }[] = [];
    const prefix = org.template ? `sector_${org.template}_` : null;
    const pick = async (listKey: string) => {
      const values = await tx.listValue.findMany({
        where: { listKey, isActive: true },
        orderBy: [{ sort: 'asc' }, { id: 'asc' }],
      });
      const own = prefix ? values.filter((v) => v.key.startsWith(prefix)) : [];
      return (own.length > 0 ? own : values).map((v) => v.id);
    };
    const sources = await pick('lead_source');
    const lostReasons = await pick('lost_reason');
    const disqualifyReasons = await pick('disqualify_reason');
    const categories = await pick('activity_category');
    const scale = SCALE[org.currency] ?? 1;
    const deals = org.template ? SECTOR_TEMPLATE_SPECS[org.template].deals : GENERIC_DEALS;

    // Empresas con su contacto principal.
    const companies: { id: string; contact: string }[] = [];
    for (const [i, c] of COMPANIES.entries()) {
      const id = await this.customers.createIn(tx, ctx, {
        kind: 'company',
        name: c.name,
        domain: c.domain,
        website: `https://${c.domain}`,
        contactPoints: [],
        addresses: [],
        tagIds: [],
        customFields: {},
      });
      const contact = await this.customers.createIn(tx, ctx, {
        kind: 'person',
        firstName: c.first,
        lastName: c.last,
        contactPoints: [
          {
            type: 'email',
            label: 'work',
            value: `${c.first[0]}.${c.last}@${c.domain}`
              .normalize('NFD')
              .replace(/\p{M}/gu, '')
              .toLowerCase(),
            isPrimary: true,
          },
        ],
        addresses: [],
        tagIds: [],
        customFields: {},
        link: { partyId: id, isPrimaryContact: true, isPrimaryCompany: true },
      });
      const createdAt = ago(140 - i * 7);
      created.push({ kind: 'party', id, createdAt }, { kind: 'party', id: contact, createdAt });
      companies.push({ id, contact });
    }

    // Leads en distintos estados.
    const statuses = await tx.leadStatus.findMany({
      where: { category: 'open', archivedAt: null },
      orderBy: [{ sort: 'asc' }, { id: 'asc' }],
    });
    for (const [i, l] of LEADS.entries()) {
      const status = l.status >= 0 ? statuses[Math.min(l.status, statuses.length - 1)] : undefined;
      const id = await this.leads.createIn(tx, ctx, {
        firstName: l.first,
        lastName: l.last,
        companyName: l.company,
        sourceId: sources.length > 0 ? sources[i % sources.length] : null,
        contactPoints: [],
        tagIds: [],
        ...(status ? { statusId: status.id } : {}),
      });
      if (l.status < 0 && disqualifyReasons[0]) {
        await this.leads.disqualifyIn(tx, ctx, id, disqualifyReasons[0], null);
      }
      created.push({ kind: 'lead', id, createdAt: ago(l.created) });
    }

    // Oportunidades abiertas, ganadas y perdidas.
    const pipelineId =
      (await this.templates.pipelineFor(tx, org.template)) ??
      (await tx.pipeline.findFirstOrThrow({ where: { isDefault: true, archivedAt: null } })).id;
    const openStages = await tx.pipelineStage.findMany({
      where: { pipelineId, category: 'open', archivedAt: null },
      orderBy: { sort: 'asc' },
    });
    const opportunityIds: string[] = [];
    for (const [i, d] of DEALS.entries()) {
      const company = companies[d.company] as { id: string; contact: string };
      const deal = deals[i % deals.length] as { es: string };
      const lost = d.result === 'lost' && lostReasons.length > 0;
      const stage = openStages[Math.min(d.stage ?? 0, openStages.length - 1)];
      const id = await this.opportunities.createIn(tx, ctx, {
        name: `${deal.es} · ${COMPANIES[d.company]?.name}`,
        partyId: company.id,
        primaryContactId: company.contact,
        dealType: 'new_business',
        amount: String(d.amount * scale),
        currency: org.currency,
        expectedCloseDate: day(d.close),
        sourceId: sources.length > 0 ? sources[i % sources.length] : null,
        tagIds: [],
        pipelineId,
        ...(stage ? { stageId: stage.id } : {}),
        contacts: [{ personId: company.contact, roleId: null }],
      });
      const createdAt = ago(d.created);
      if (d.result === 'won' || lost) {
        const { version } = await tx.opportunity.findUniqueOrThrow({ where: { id } });
        if (d.result === 'won') {
          await this.opportunities.winIn(tx, ctx, id, {
            closedOn: day(d.close),
            markCustomer: true,
            openActivities: 'keep',
            version,
          });
        } else {
          await this.opportunities.loseIn(tx, ctx, id, {
            reasonId: lostReasons[i % lostReasons.length] as string,
            closedOn: day(d.close),
            openActivities: 'keep',
            version,
          });
        }
      }
      await this.backdate(tx, id, createdAt);
      created.push({ kind: 'opportunity', id });
      opportunityIds.push(id);
    }

    // Actividades: hechas en el pasado, pendientes y algunas vencidas.
    const plan: {
      deal: number;
      type: 'call' | 'meeting' | 'email' | 'task';
      days: number;
      done: boolean;
      es: string;
    }[] = [
      { deal: 0, type: 'call', days: 9, done: true, es: 'Llamada de calificación' },
      { deal: 1, type: 'meeting', days: 20, done: true, es: 'Reunión de relevamiento' },
      { deal: 2, type: 'email', days: 15, done: true, es: 'Envío de propuesta' },
      { deal: 3, type: 'meeting', days: 6, done: true, es: 'Revisión de condiciones' },
      { deal: 5, type: 'call', days: 14, done: true, es: 'Confirmación de inicio' },
      { deal: 7, type: 'meeting', days: 66, done: true, es: 'Presentación final' },
      { deal: 4, type: 'call', days: 2, done: true, es: 'Seguimiento' },
      { deal: 0, type: 'meeting', days: -1, done: false, es: 'Reunión de descubrimiento' },
      { deal: 1, type: 'call', days: -2, done: false, es: 'Llamada de seguimiento' },
      { deal: 3, type: 'task', days: -5, done: false, es: 'Preparar contrato' },
      { deal: 4, type: 'email', days: -9, done: false, es: 'Enviar caso de éxito' },
      { deal: 2, type: 'task', days: 3, done: false, es: 'Responder consultas de la propuesta' },
      { deal: 1, type: 'task', days: 1, done: false, es: 'Actualizar presupuesto' },
    ];
    for (const [i, a] of plan.entries()) {
      const opportunityId = opportunityIds[a.deal] as string;
      const company = companies[DEALS[a.deal]?.company ?? 0] as { id: string };
      const at = new Date(now - a.days * DAY);
      at.setUTCHours(13 + (i % 5), 0, 0, 0);
      const id = await this.activities.createIn(tx, ctx, {
        type: a.type,
        subject: a.es,
        status: a.done ? 'completed' : 'planned',
        at: at.toISOString(),
        allDay: false,
        timezone: org.timezone,
        durationMinutes: a.type === 'meeting' ? 60 : a.type === 'call' ? 20 : null,
        categoryId: categories.length > 0 ? categories[i % categories.length] : null,
        ownerId: ctx.memberId,
        customerIds: [company.id],
        leadIds: [],
        opportunityIds: [opportunityId],
        participants: [],
        reminders: [],
      });
      created.push({ kind: 'activity', id });
    }

    const of = (kind: Kind) => created.filter((c) => c.kind === kind).map((c) => c.id);
    await tx.party.updateMany({ where: { id: { in: of('party') } }, data: { isDemo: true } });
    await tx.lead.updateMany({ where: { id: { in: of('lead') } }, data: { isDemo: true } });
    await tx.opportunity.updateMany({
      where: { id: { in: of('opportunity') } },
      data: { isDemo: true },
    });
    for (const c of created) {
      if (!c.createdAt) continue;
      if (c.kind === 'party') {
        await tx.party.update({ where: { id: c.id }, data: { createdAt: c.createdAt } });
      } else if (c.kind === 'lead') {
        await tx.lead.update({ where: { id: c.id }, data: { createdAt: c.createdAt } });
      }
    }
    await tx.demoRecord.createMany({
      data: created.map((c) => ({
        organizationId: currentOrganizationId(),
        entityType: c.kind,
        entityId: c.id,
      })),
    });
    return created.length;
  }

  /**
   * Ubica la creación (y el ingreso a la etapa) en el pasado, antes del cierre. El historial de
   * etapas es append-only y conserva la fecha real de la carga.
   */
  private async backdate(tx: Tx, id: string, createdAt: Date): Promise<void> {
    const o = await tx.opportunity.findUniqueOrThrow({ where: { id } });
    await tx.opportunity.update({
      where: { id },
      data: { createdAt, ...(o.status === 'open' ? { stageEnteredAt: createdAt } : {}) },
    });
  }

  private async changed(tx: Tx): Promise<void> {
    await this.outbox.record(tx, {
      eventType: DomainEventType.settingsUpdated,
      entityType: 'settings',
      entityId: currentOrganizationId(),
      payload: { action: 'onboarding.demo' },
    });
  }
}
