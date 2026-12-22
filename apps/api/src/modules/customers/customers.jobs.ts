import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import {
  DomainEventType,
  ErrorCode,
  PARTY_FIELD_ENTITIES,
  type SearchResult,
  type TrashItem,
} from '@crm/contracts';
import { type DomainEvent, Prisma } from '@crm/db';
import type { Clock } from '@crm/shared';
import type { Job } from 'bullmq';
import { CLOCK } from '../../core/clock/clock';
import { ENV } from '../../core/config/config.module';
import type { Env } from '../../core/config/env';
import { requestContext } from '../../core/context/request-context';
import type { Tx } from '../../core/db/prisma.service';
import { SystemDb } from '../../core/db/system-db';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { ConsumerRegistry } from '../../core/outbox/consumer-registry';
import { JobRegistry } from '../../core/queue/job-registry';
import { QueueService } from '../../core/queue/queue.service';
import { jobId, QueueName } from '../../core/queue/queues';
import { Scheduler } from '../../core/queue/scheduler';
import type { AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { CustomFieldsService } from '../customization/custom-fields.service';
import { LookupsService } from '../customization/lookups.service';
import { SearchService } from '../search/search.service';
import { mainEmail } from './customer-reader';
import { DuplicatesService } from './duplicates.service';
import { PartyAccess } from './party-access';

const DAY_MS = 24 * 60 * 60 * 1000;
const DAILY_JOB = 'customers.daily';
const DAILY_ORG_JOB = 'customers.daily-org';
const REINDEX_JOB = 'customers.reindex';
const BATCH = 200;

interface OrgJob {
  organizationId: string;
}

/** Índice de búsqueda, detección de duplicados y papelera, en segundo plano. */
@Injectable()
export class CustomersJobs implements OnModuleInit {
  private readonly logger = new Logger(CustomersJobs.name);

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly systemDb: SystemDb,
    private readonly access: PartyAccess,
    private readonly fields: CustomFieldsService,
    private readonly lookups: LookupsService,
    private readonly search: SearchService,
    private readonly duplicates: DuplicatesService,
    private readonly audit: AuditService,
    private readonly consumers: ConsumerRegistry,
    private readonly jobs: JobRegistry,
    private readonly queues: QueueService,
    private readonly scheduler: Scheduler,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onModuleInit(): void {
    this.search.register({
      entityType: 'party',
      permission: 'customers.view',
      hydrate: (tx, ctx, ids) => this.hydrate(tx, ctx, ids),
    });

    this.consumers.register({
      name: 'customers.search-indexer',
      eventTypes: [
        DomainEventType.partyCreated,
        DomainEventType.partyUpdated,
        DomainEventType.partyOwnerChanged,
        DomainEventType.partyDeleted,
        DomainEventType.partyRestored,
        DomainEventType.partyMerged,
        DomainEventType.partyMergeReverted,
      ],
      handle: async (event, tx) => {
        await this.index(tx, [event.entityId, ...(await this.peopleOf(tx, event))]);
      },
    });
    this.consumers.register({
      name: 'customers.duplicate-detector',
      eventTypes: [
        DomainEventType.partyCreated,
        DomainEventType.partyUpdated,
        DomainEventType.partyRestored,
      ],
      handle: async (event, tx) => this.duplicates.detect(tx, event.entityId),
    });
    this.consumers.register({
      // Un campo que dejó de ser buscable, o pasó a ser sensible, no puede seguir en el índice.
      name: 'customers.reindex-on-field-change',
      eventTypes: [DomainEventType.settingsUpdated],
      handle: async (event) => {
        if (event.entityType !== 'custom_field') return;
        await this.queues
          .get(QueueName.maintenance)
          .add(REINDEX_JOB, { organizationId: event.organizationId } satisfies OrgJob, {
            jobId: jobId('customers-reindex', event.id),
          });
      },
    });

    this.scheduler.register({
      id: 'customers-daily',
      queue: QueueName.maintenance,
      jobName: DAILY_JOB,
      everyMs: DAY_MS,
    });
    this.jobs.register(QueueName.maintenance, DAILY_JOB, async () => {
      const orgs = (await this.systemDb.listOrganizations()).filter((o) => o.status === 'active');
      await this.queues.get(QueueName.maintenance).addBulk(
        orgs.map((o) => ({
          name: DAILY_ORG_JOB,
          data: { organizationId: o.id } satisfies OrgJob,
        })),
      );
      return { organizations: orgs.length };
    });
    this.jobs.register(QueueName.maintenance, DAILY_ORG_JOB, (job) =>
      this.forOrg(job, () => this.daily(job)),
    );
    this.jobs.register(QueueName.maintenance, REINDEX_JOB, (job) =>
      this.forOrg(job, () => this.reindex((job.data as OrgJob).organizationId)),
    );
  }

  // ── Búsqueda ─────────────────────────────────────────────────
  /** Vuelve a indexar todos los registros de una organización. */
  async reindex(organizationId: string): Promise<{ indexed: number }> {
    let after: string | undefined;
    let indexed = 0;
    for (;;) {
      const ids = await this.tenantDb.run(
        async (tx) => {
          const rows = await tx.party.findMany({
            where: { deletedAt: null, ...(after ? { id: { gt: after } } : {}) },
            orderBy: { id: 'asc' },
            select: { id: true },
            take: BATCH,
          });
          await this.index(
            tx,
            rows.map((r) => r.id),
          );
          return rows.map((r) => r.id);
        },
        { organizationId, timeoutMs: 60_000 },
      );
      indexed += ids.length;
      if (ids.length < BATCH) return { indexed };
      after = ids[ids.length - 1];
    }
  }

  private async index(tx: Tx, ids: string[]): Promise<void> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return;
    const definitions = await this.fields.definitions(tx, PARTY_FIELD_ENTITIES);
    const rows = await tx.party.findMany({
      where: { id: { in: unique }, deletedAt: null },
      include: {
        contactPoints: { orderBy: [{ isPrimary: 'desc' }, { sort: 'asc' }] },
        company: true,
        person: {
          include: {
            relationships: {
              where: { status: 'current' },
              orderBy: { isPrimaryCompany: 'desc' },
              include: { company: { include: { party: { select: { displayName: true } } } } },
            },
          },
        },
      },
    });
    const found = new Set(rows.map((r) => r.id));
    await this.search.remove(
      tx,
      'party',
      unique.filter((id) => !found.has(id)),
    );
    for (const p of rows) {
      const companies = p.person?.relationships.map((r) => r.company.party.displayName) ?? [];
      const email = mainEmail(p.contactPoints);
      await this.search.index(tx, {
        entityType: 'party',
        entityId: p.id,
        title: p.displayName,
        subtitle: [companies[0] ?? p.company?.domain, email].filter(Boolean).join(' · ') || null,
        text: [
          ...p.contactPoints.flatMap((c) => [c.value, c.normalizedValue]),
          ...companies,
          p.company?.legalName ?? '',
          p.company?.domain ?? '',
          p.company?.taxId ?? '',
          p.company?.taxIdKey ?? '',
          this.fields.searchText(
            definitions.filter((d) => d.entityType === p.kind),
            p.customFields,
          ),
        ].filter(Boolean),
        ownerId: p.ownerId,
        teamId: p.teamId,
        updatedAt: p.updatedAt,
      });
    }
  }

  /** El nombre de la empresa aparece en la búsqueda de sus personas. */
  private async peopleOf(tx: Tx, event: DomainEvent): Promise<string[]> {
    const { fields } = event.payload as { fields?: string[] };
    if (event.eventType === DomainEventType.partyUpdated && !fields?.includes('displayName')) {
      return [];
    }
    const rows = await tx.partyRelationship.findMany({
      where: { companyId: event.entityId, status: 'current' },
      select: { personId: true },
      take: 1000,
    });
    return rows.map((r) => r.personId);
  }

  /** El índice puede ir unos instantes por detrás: aquí decide el registro actual. */
  private async hydrate(tx: Tx, ctx: AccessContext, ids: string[]): Promise<SearchResult[]> {
    const visible = await tx.party.findMany({
      where: { AND: [this.access.where(ctx), { deletedAt: null, id: { in: ids } }] },
      select: { id: true, kind: true, displayName: true },
    });
    const docs = await tx.searchDocument.findMany({
      where: { entityType: 'party', entityId: { in: ids } },
      select: { entityId: true, subtitle: true },
    });
    return ids.flatMap((id): SearchResult[] => {
      const party = visible.find((p) => p.id === id);
      if (!party) return [];
      return [
        {
          entityType: 'customer',
          id,
          kind: party.kind,
          title: party.displayName,
          subtitle: docs.find((d) => d.entityId === id)?.subtitle ?? null,
        },
      ];
    });
  }

  // ── Papelera ─────────────────────────────────────────────────
  trash(): Promise<{ items: TrashItem[] }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.party.findMany({
        where: {
          AND: [
            this.access.where(ctx, 'customers.delete'),
            { deletedAt: { not: null }, mergedIntoId: null },
          ],
        },
        orderBy: [{ deletedAt: 'desc' }, { id: 'asc' }],
        take: 200,
      });
      const members = await this.lookups.memberRefs(
        tx,
        rows.map((r) => r.deletedBy),
      );
      return {
        items: rows.map((r) => {
          const deletedAt = r.deletedAt as Date;
          return {
            id: r.id,
            kind: r.kind,
            name: r.displayName,
            deletedAt: deletedAt.toISOString(),
            deletedBy: members.get(r.deletedBy ?? '') ?? null,
            purgeAt: new Date(
              deletedAt.getTime() + this.env.TRASH_RETENTION_DAYS * DAY_MS,
            ).toISOString(),
          };
        }),
      };
    });
  }

  private async daily(job: Job): Promise<unknown> {
    const { organizationId } = job.data as OrgJob;
    const options = { organizationId, timeoutMs: 120_000 };
    const duplicates = await this.tenantDb.run((tx) => this.duplicates.detectAll(tx), options);
    const before = new Date(this.clock.now().getTime() - this.env.TRASH_RETENTION_DAYS * DAY_MS);
    let purged = 0;
    for (;;) {
      const count = await this.tenantDb.run((tx) => this.purge(tx, before), options);
      purged += count;
      if (count < BATCH) break;
    }
    // Vencido el plazo, una fusión ya no puede deshacerse y su copia se descarta.
    await this.tenantDb.run(
      (tx) =>
        tx.mergeRecord.updateMany({
          where: { mergedAt: { lt: before }, NOT: { snapshot: { equals: Prisma.DbNull } } },
          data: { snapshot: Prisma.DbNull, moved: Prisma.DbNull },
        }),
      options,
    );
    const result = { duplicates, purged };
    this.logger.log({ organizationId, ...result }, 'Mantenimiento diario de clientes');
    return result;
  }

  /** Eliminación definitiva desde la papelera, antes de que venza el plazo. */
  purgeOne(id: string): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const { party } = await this.access.load(tx, ctx, id, 'customers.delete', { deleted: true });
      if (party.mergedIntoId) throw new AppError(ErrorCode.notFound);
      await this.audit.record(tx, {
        category: 'data',
        action: 'party.purged',
        entityType: 'party',
        entityId: id,
        context: { name: party.displayName },
      });
      await this.purgeIds(tx, [id]);
    });
  }

  /** Elimina definitivamente lo que superó el plazo de la papelera (D13). */
  async purge(tx: Tx, before: Date): Promise<number> {
    const rows = await tx.party.findMany({
      where: { deletedAt: { lt: before } },
      orderBy: { deletedAt: 'asc' },
      select: { id: true },
      take: BATCH,
    });
    return this.purgeIds(
      tx,
      rows.map((r) => r.id),
    );
  }

  /** Las notas y archivos que quedan sin registro los elimina el módulo de colaboración. */
  private async purgeIds(tx: Tx, requested: string[]): Promise<number> {
    if (requested.length === 0) return 0;
    // Los absorbidos por una fusión se van con el registro que los absorbió.
    const absorbed = await tx.party.findMany({
      where: { mergedIntoId: { in: requested } },
      select: { id: true },
    });
    const ids = [...new Set([...requested, ...absorbed.map((r) => r.id)])];
    await tx.company.updateMany({
      where: { parentCompanyId: { in: ids } },
      data: { parentCompanyId: null },
    });
    await tx.party.updateMany({
      where: { mergedIntoId: { in: ids } },
      data: { mergedIntoId: null },
    });
    // El lead de origen sigue convertido (fecha y autor), sin el vínculo al registro purgado.
    await tx.lead.updateMany({
      where: { convertedPersonId: { in: ids } },
      data: { convertedPersonId: null },
    });
    await tx.lead.updateMany({
      where: { convertedCompanyId: { in: ids } },
      data: { convertedCompanyId: null },
    });
    await tx.duplicateCandidate.deleteMany({
      where: { OR: [{ recordAId: { in: ids } }, { recordBId: { in: ids } }] },
    });
    // Su copia para deshacer la fusión tampoco puede sobrevivir al registro.
    await tx.mergeRecord.deleteMany({
      where: { OR: [{ survivorId: { in: ids } }, { mergedId: { in: ids } }] },
    });
    // Sus servicios contratados, con sus períodos y renovaciones (E9).
    await tx.contractedService.deleteMany({ where: { partyId: { in: ids } } });
    // Sus oportunidades se van con el cliente (E5). Las de otros pierden el contacto purgado.
    const opportunityIds = (
      await tx.opportunity.findMany({ where: { partyId: { in: ids } }, select: { id: true } })
    ).map((o) => o.id);
    await tx.opportunity.updateMany({
      where: { primaryContactId: { in: ids } },
      data: { primaryContactId: null },
    });
    await tx.lead.updateMany({
      where: { convertedOpportunityId: { in: opportunityIds } },
      data: { convertedOpportunityId: null },
    });
    // Una actividad sin ninguno de sus registros pasaría por tarea personal.
    await tx.activity.deleteMany({
      where: {
        links: {
          some: { OR: [{ partyId: { in: ids } }, { opportunityId: { in: opportunityIds } }] },
          none: {
            OR: [
              { partyId: { notIn: ids } },
              { leadId: { not: null } },
              // `notIn: []` sería verdadero para todas las filas, incluidas las nulas.
              { opportunityId: { not: null, notIn: opportunityIds } },
            ],
          },
        },
      },
    });
    // Las propuestas del cliente y de sus oportunidades se van con ellos (E6); las de otros
    // clientes pierden el contacto purgado.
    const proposalWhere = {
      OR: [{ partyId: { in: ids } }, { opportunityId: { in: opportunityIds } }],
    };
    const proposals = await tx.proposal.findMany({ where: proposalWhere, select: { id: true } });
    await this.search.remove(
      tx,
      'proposal',
      proposals.map((p) => p.id),
    );
    await tx.proposal.deleteMany({ where: proposalWhere });
    await tx.proposal.updateMany({
      where: { contactPersonId: { in: ids } },
      data: { contactPersonId: null },
    });
    await this.search.remove(tx, 'opportunity', opportunityIds);
    await tx.opportunity.deleteMany({ where: { id: { in: opportunityIds } } });
    await this.search.remove(tx, 'party', ids);
    const { count } = await tx.party.deleteMany({ where: { id: { in: ids } } });
    return count;
  }

  private forOrg<T>(job: Job, fn: () => Promise<T>): Promise<T> {
    const { organizationId } = job.data as OrgJob;
    return requestContext.run(
      { requestId: `job:${job.id}`, actorType: 'system', organizationId },
      fn,
    );
  }
}
