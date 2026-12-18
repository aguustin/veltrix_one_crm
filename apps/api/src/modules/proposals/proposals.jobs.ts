import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { DomainEventType, type ProposalTrashItem, type SearchResult } from '@crm/contracts';
import { newId, type Clock } from '@crm/shared';
import type { Job } from 'bullmq';
import { CLOCK } from '../../core/clock/clock';
import { ENV } from '../../core/config/config.module';
import type { Env } from '../../core/config/env';
import { requestContext } from '../../core/context/request-context';
import type { Tx } from '../../core/db/prisma.service';
import { SystemDb } from '../../core/db/system-db';
import { TenantDb } from '../../core/db/tenant-db';
import { ConsumerRegistry } from '../../core/outbox/consumer-registry';
import { Outbox } from '../../core/outbox/outbox';
import { JobRegistry } from '../../core/queue/job-registry';
import { QueueService } from '../../core/queue/queue.service';
import { QueueName } from '../../core/queue/queues';
import { Scheduler } from '../../core/queue/scheduler';
import type { AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { dayOf } from '../catalog/pricing';
import { TimelineRecorder } from '../collaboration/timeline-recorder';
import { OBJECT_STORAGE, type ObjectStorage } from '../collaboration/storage';
import { LookupsService } from '../customization/lookups.service';
import { Notifier } from '../notifications/notifier';
import { SearchService } from '../search/search.service';
import { PdfRenderer } from './pdf';
import { ProposalAccess } from './proposal-access';
import { ProposalReader } from './proposal-reader';
import { renderProposal } from './proposal-render';
import { PDF_JOB, ProposalsService, type PdfJob } from './proposals.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const EXPIRY_JOB = 'proposals.expire';
const DAILY_JOB = 'proposals.daily';
const DAILY_ORG_JOB = 'proposals.daily-org';
const BATCH = 200;

/** Búsqueda, PDF, vencimiento y papelera de propuestas. */
@Injectable()
export class ProposalsJobs implements OnModuleInit {
  private readonly logger = new Logger(ProposalsJobs.name);

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly systemDb: SystemDb,
    private readonly access: ProposalAccess,
    private readonly proposals: ProposalsService,
    private readonly reader: ProposalReader,
    private readonly pdf: PdfRenderer,
    private readonly lookups: LookupsService,
    private readonly notifier: Notifier,
    private readonly search: SearchService,
    private readonly timeline: TimelineRecorder,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    private readonly consumers: ConsumerRegistry,
    private readonly jobs: JobRegistry,
    private readonly queues: QueueService,
    private readonly scheduler: Scheduler,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onModuleInit(): void {
    this.search.register({
      entityType: 'proposal',
      permission: 'proposals.view',
      hydrate: (tx, ctx, ids) => this.hydrate(tx, ctx, ids),
    });

    this.notifier.registerProposals(async (tx, ctx, ids) => {
      const refs = await this.access.refs(tx, ctx, ids);
      return new Map(
        [...refs].flatMap(([id, proposal]) =>
          proposal.restricted ? [] : [[id, { kind: 'proposal' as const, proposal }]],
        ),
      );
    });

    // El PDF se genera después de confirmar la transacción que lo pidió.
    this.consumers.register({
      name: 'proposals.pdf-requested',
      eventTypes: [DomainEventType.proposalPdfRequested],
      handle: async (event) => {
        const job: PdfJob = {
          organizationId: event.organizationId,
          versionId: event.entityId,
          requestedAt: (event.payload as { requestedAt: string }).requestedAt,
        };
        await this.queues.get(QueueName.documents).add(PDF_JOB, job, {
          attempts: 3,
          backoff: { type: 'exponential', delay: 2000 },
          removeOnComplete: 100,
          removeOnFail: 500,
        });
      },
    });
    this.jobs.register(QueueName.documents, PDF_JOB, (job) => {
      const data = job.data as PdfJob;
      return requestContext.run(
        { requestId: `job:${job.id}`, actorType: 'system', organizationId: data.organizationId },
        () => this.generate(data),
      );
    });

    // El nombre del cliente es parte del resultado de búsqueda.
    this.consumers.register({
      name: 'proposals.party-changed',
      eventTypes: [
        DomainEventType.partyUpdated,
        DomainEventType.partyMerged,
        DomainEventType.partyMergeReverted,
        DomainEventType.opportunityDeleted,
        DomainEventType.opportunityRestored,
      ],
      handle: async (event, tx) => {
        const merged = (event.payload as { survivorId?: string; mergedId?: string }) ?? {};
        const ids = [event.entityId, merged.survivorId, merged.mergedId].filter(
          (id): id is string => typeof id === 'string',
        );
        const rows = await tx.proposal.findMany({
          where: { OR: [{ partyId: { in: ids } }, { opportunityId: { in: ids } }] },
          select: { id: true, deletedAt: true, opportunity: { select: { deletedAt: true } } },
        });
        const gone = rows.filter((r) => r.deletedAt || r.opportunity.deletedAt).map((r) => r.id);
        await this.search.remove(tx, 'proposal', gone);
        for (const r of rows) if (!gone.includes(r.id)) await this.proposals.index(tx, r.id);
      },
    });

    // Vencimiento: cada hora, para no esperar un día entero (la validez es por fecha local).
    this.scheduler.register({
      id: 'proposals-expire',
      queue: QueueName.scheduled,
      jobName: EXPIRY_JOB,
      everyMs: 60 * 60 * 1000,
    });
    this.jobs.register(QueueName.scheduled, EXPIRY_JOB, async () => {
      let expired = 0;
      for (const o of (await this.systemDb.listOrganizations()).filter(
        (x) => x.status === 'active',
      )) {
        expired += await requestContext.run(
          { requestId: `job:${EXPIRY_JOB}`, actorType: 'system', organizationId: o.id },
          () => this.expire(o.id),
        );
      }
      return { expired };
    });

    this.scheduler.register({
      id: 'proposals-daily',
      queue: QueueName.maintenance,
      jobName: DAILY_JOB,
      everyMs: DAY_MS,
    });
    this.jobs.register(QueueName.maintenance, DAILY_JOB, async () => {
      const orgs = (await this.systemDb.listOrganizations()).filter((o) => o.status === 'active');
      await this.queues
        .get(QueueName.maintenance)
        .addBulk(orgs.map((o) => ({ name: DAILY_ORG_JOB, data: { organizationId: o.id } })));
      return { organizations: orgs.length };
    });
    this.jobs.register(QueueName.maintenance, DAILY_ORG_JOB, (job) =>
      this.forOrg(job, () =>
        this.purgeExpired((job.data as { organizationId: string }).organizationId),
      ),
    );
  }

  // ── PDF ──────────────────────────────────────────────────────
  /** Genera el PDF de una versión y lo guarda como archivo de la oportunidad. */
  async generate(job: PdfJob): Promise<{ fileId: string | null; ms: number }> {
    const started = Date.now();
    const prepared = await this.tenantDb.run(
      async (tx) => {
        const v = await tx.proposalVersion.findFirst({ where: { id: job.versionId } });
        // Otro pedido más nuevo, una edición o un PDF ya generado lo dejan sin efecto.
        if (!v || v.pdfFileId || v.pdfRequestedAt?.toISOString() !== job.requestedAt) return null;
        const p = await tx.proposal.findFirstOrThrow({ where: { id: v.proposalId } });
        const model = await this.reader.renderModel(tx, p, v.id);
        return { p, v, html: renderProposal(model), pageSize: model.pageSize };
      },
      { organizationId: job.organizationId },
    );
    if (!prepared) return { fileId: null, ms: Date.now() - started };
    const { p, v } = prepared;
    const body = await this.pdf.render(prepared.html, prepared.pageSize);
    const fileId = newId();
    const storageKey = `${job.organizationId}/${fileId}`;
    const filename = `${p.number}-v${v.versionNumber}.pdf`;
    await this.storage.put(storageKey, body, { filename, mimeType: 'application/pdf' });
    const attached = await this.tenantDb.run(
      async (tx) => {
        const current = await tx.proposalVersion.findFirst({ where: { id: v.id } });
        if (
          !current ||
          current.pdfFileId ||
          current.pdfRequestedAt?.toISOString() !== job.requestedAt
        ) {
          return false;
        }
        await tx.file.create({
          data: {
            id: fileId,
            organizationId: job.organizationId,
            storageKey,
            filename,
            mimeType: 'application/pdf',
            sizeBytes: body.length,
            // Lo generó el CRM: no hace falta analizarlo.
            scanStatus: 'clean',
            uploadedBy: v.sentBy ?? p.ownerId,
          },
        });
        // Sólo el PDF enviado queda entre los archivos de la oportunidad. El de un borrador se
        // descarta al editar o enviar, y el mantenimiento de archivos lo elimina.
        if (current.lockedAt) {
          await tx.fileLink.create({
            data: {
              id: newId(),
              organizationId: job.organizationId,
              fileId,
              opportunityId: p.opportunityId,
            },
          });
        }
        await tx.proposalVersion.update({
          where: { id: v.id },
          data: { pdfFileId: fileId, pdfRequestedAt: null },
        });
        await this.audit.record(tx, {
          category: 'data',
          action: 'proposal.pdf_generated',
          entityType: 'proposal',
          entityId: p.id,
          context: {
            versionNumber: v.versionNumber,
            sizeBytes: body.length,
            ms: Date.now() - started,
          },
        });
        return true;
      },
      { organizationId: job.organizationId },
    );
    if (!attached) await this.storage.delete(storageKey);
    const ms = Date.now() - started;
    this.logger.log({ versionId: v.id, ms, sizeBytes: body.length }, 'PDF de propuesta');
    return { fileId: attached ? fileId : null, ms };
  }

  // ── Vencimiento ──────────────────────────────────────────────
  async expire(organizationId: string): Promise<number> {
    return this.tenantDb.run(
      async (tx) => {
        const today = await this.reader.today(tx);
        const rows = await tx.proposal.findMany({
          where: { status: 'sent', deletedAt: null, validUntil: { lt: dayOf(today) } },
          take: 1000,
        });
        for (const p of rows) {
          await this.proposals.closeOpen(tx, p, 'expired', null);
          await this.audit.record(tx, {
            category: 'data',
            action: 'proposal.expired',
            entityType: 'proposal',
            entityId: p.id,
            context: { validUntil: today },
          });
          await this.timeline.add(tx, {
            type: 'proposal_expired',
            partyIds: [p.partyId],
            opportunityIds: [p.opportunityId],
            payload: { number: p.number },
            source: { type: 'proposal', id: p.id },
          });
          await this.outbox.record(tx, {
            eventType: DomainEventType.proposalExpired,
            entityType: 'proposal',
            entityId: p.id,
            payload: {},
          });
        }
        return rows.length;
      },
      { organizationId, timeoutMs: 120_000 },
    );
  }

  // ── Papelera ─────────────────────────────────────────────────
  trash(): Promise<{ items: ProposalTrashItem[] }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.proposal.findMany({
        where: { AND: [this.access.where(ctx, 'proposals.delete'), { deletedAt: { not: null } }] },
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
            number: r.number,
            title: r.title,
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

  purgeOne(id: string): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const p = await this.access.load(tx, ctx, id, 'proposals.delete', { deleted: true });
      await this.audit.record(tx, {
        category: 'data',
        action: 'proposal.purged',
        entityType: 'proposal',
        entityId: id,
        context: { number: p.number },
      });
      await purgeProposals(tx, this.search, [id]);
    });
  }

  private async purgeExpired(organizationId: string): Promise<{ purged: number }> {
    const before = new Date(this.clock.now().getTime() - this.env.TRASH_RETENTION_DAYS * DAY_MS);
    let purged = 0;
    for (;;) {
      const count = await this.tenantDb.run(
        async (tx) => {
          const rows = await tx.proposal.findMany({
            where: { deletedAt: { lt: before } },
            orderBy: { deletedAt: 'asc' },
            select: { id: true },
            take: BATCH,
          });
          return purgeProposals(
            tx,
            this.search,
            rows.map((r) => r.id),
          );
        },
        { organizationId, timeoutMs: 120_000 },
      );
      purged += count;
      if (count < BATCH) break;
    }
    this.logger.log({ organizationId, purged }, 'Mantenimiento diario de propuestas');
    return { purged };
  }

  private async hydrate(tx: Tx, ctx: AccessContext, ids: string[]): Promise<SearchResult[]> {
    const visible = await tx.proposal.findMany({
      where: {
        AND: [
          this.access.where(ctx),
          { deletedAt: null, id: { in: ids }, opportunity: { deletedAt: null } },
        ],
      },
      select: { id: true, number: true, title: true, party: { select: { displayName: true } } },
    });
    return ids.flatMap((id): SearchResult[] => {
      const p = visible.find((v) => v.id === id);
      return p
        ? [
            {
              entityType: 'proposal',
              id,
              title: `${p.number} · ${p.title}`,
              subtitle: p.party.displayName,
            },
          ]
        : [];
    });
  }

  private forOrg<T>(job: Job, fn: () => Promise<T>): Promise<T> {
    const { organizationId } = job.data as { organizationId: string };
    return requestContext.run(
      { requestId: `job:${job.id}`, actorType: 'system', organizationId },
      fn,
    );
  }
}

/**
 * Eliminación definitiva: con la propuesta se van sus versiones, líneas, aprobaciones y
 * decisiones (el trigger de inmutabilidad lo permite porque la propuesta ya no existe). Los PDF
 * quedan como archivos de la oportunidad.
 */
export async function purgeProposals(
  tx: Tx,
  search: SearchService,
  ids: string[],
): Promise<number> {
  if (ids.length === 0) return 0;
  await search.remove(tx, 'proposal', ids);
  const { count } = await tx.proposal.deleteMany({ where: { id: { in: ids } } });
  return count;
}
