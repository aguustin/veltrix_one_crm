import { createHash } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import {
  DomainEventType,
  ErrorCode,
  fileType,
  type CreateFile,
  type FileDto,
  type FileUpload,
  type MemberRef,
} from '@crm/contracts';
import type { File, Prisma } from '@crm/db';
import { newId, type Clock } from '@crm/shared';
import type { Job } from 'bullmq';
import { CLOCK } from '../../core/clock/clock';
import { ENV } from '../../core/config/config.module';
import type { Env } from '../../core/config/env';
import { requestContext } from '../../core/context/request-context';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { SystemDb } from '../../core/db/system-db';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { ConsumerRegistry } from '../../core/outbox/consumer-registry';
import { Outbox } from '../../core/outbox/outbox';
import { JobRegistry } from '../../core/queue/job-registry';
import { QueueService } from '../../core/queue/queue.service';
import { jobId, QueueName } from '../../core/queue/queues';
import { Scheduler } from '../../core/queue/scheduler';
import type { AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { LookupsService } from '../customization/lookups.service';
import { RecordAccessResolver, type LinkAccess } from './record-access';
import { linkColumn, linkRefs, timelineTargets, type RecordRef } from './record-key';
import { FILE_SCANNER, OBJECT_STORAGE, type FileScanner, type ObjectStorage } from './storage';
import { TimelineRecorder } from './timeline-recorder';

const DAY_MS = 24 * 60 * 60 * 1000;
const SCAN_JOB = 'files.scan';
const CLEANUP_JOB = 'files.cleanup';
const CLEANUP_ORG_JOB = 'files.cleanup-org';
const BATCH = 100;

interface ScanJob {
  organizationId: string;
  fileId: string;
}

/**
 * Adjuntos (docs/arquitectura.md §15): el navegador sube directo al almacenamiento con una URL
 * firmada, el worker analiza el archivo y sólo entonces puede descargarse.
 */
@Injectable()
export class FilesService implements OnModuleInit {
  private readonly logger = new Logger(FilesService.name);

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly systemDb: SystemDb,
    private readonly access: RecordAccessResolver,
    private readonly lookups: LookupsService,
    private readonly timeline: TimelineRecorder,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    private readonly consumers: ConsumerRegistry,
    private readonly jobs: JobRegistry,
    private readonly queues: QueueService,
    private readonly scheduler: Scheduler,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(FILE_SCANNER) private readonly scanner: FileScanner,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onModuleInit(): void {
    this.consumers.register({
      name: 'collaboration.file-scan',
      eventTypes: [DomainEventType.fileUploaded],
      handle: async (event) => {
        await this.queues
          .get(QueueName.maintenance)
          .add(
            SCAN_JOB,
            { organizationId: event.organizationId, fileId: event.entityId } satisfies ScanJob,
            { jobId: jobId('file-scan', event.entityId) },
          );
      },
    });
    this.jobs.register(QueueName.maintenance, SCAN_JOB, (job) => this.scan(job));

    this.scheduler.register({
      id: 'files-cleanup',
      queue: QueueName.maintenance,
      jobName: CLEANUP_JOB,
      everyMs: DAY_MS,
    });
    this.jobs.register(QueueName.maintenance, CLEANUP_JOB, async () => {
      const orgs = (await this.systemDb.listOrganizations()).filter((o) => o.status === 'active');
      await this.queues
        .get(QueueName.maintenance)
        .addBulk(orgs.map((o) => ({ name: CLEANUP_ORG_JOB, data: { organizationId: o.id } })));
    });
    this.jobs.register(QueueName.maintenance, CLEANUP_ORG_JOB, (job) =>
      this.cleanup((job.data as { organizationId: string }).organizationId),
    );
  }

  // ── Uso desde una ficha ──────────────────────────────────────
  list(ref: RecordRef): Promise<{ items: FileDto[] }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const can = await this.access.load(tx, ctx, ref);
      const files = await tx.file.findMany({
        where: {
          AND: [
            this.visible(ctx),
            {
              deletedAt: null,
              scanStatus: { not: 'uploading' },
              links: { some: linkColumn(ref) },
            },
          ],
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take: 200,
      });
      return { items: await this.toDto(tx, ctx, files, can) };
    });
  }

  async create(ref: RecordRef, input: CreateFile): Promise<FileUpload> {
    const ctx = this.access.current();
    const mimeType = fileType(input.filename) as string;
    const file = await this.tenantDb.run(async (tx) => {
      await this.access.load(tx, ctx, ref, 'edit');
      const id = newId();
      const organizationId = currentOrganizationId();
      const created = await tx.file.create({
        data: {
          id,
          organizationId,
          // Sin el nombre original: no aporta y puede contener datos personales.
          storageKey: `${organizationId}/${id}`,
          filename: input.filename,
          mimeType,
          sizeBytes: input.sizeBytes,
          visibility: input.visibility,
          uploadedBy: ctx.memberId,
        },
      });
      await tx.fileLink.create({
        data: { id: newId(), organizationId, fileId: id, ...linkColumn(ref) },
      });
      const [dto] = await this.toDto(tx, ctx, [created], { edit: true, delete: true });
      return { dto: dto as FileDto, key: created.storageKey };
    });
    const { sizeBytes } = input;
    const upload = await this.storage.presignUpload(file.key, {
      filename: file.dto.filename,
      mimeType,
      sizeBytes,
    });
    return { file: file.dto, upload };
  }

  /** Confirma la subida: comprueba que el archivo llegó completo y lo envía a analizar. */
  async complete(id: string): Promise<FileDto> {
    const ctx = this.access.current();
    const pending = await this.tenantDb.run((tx) =>
      tx.file.findFirst({
        where: { id, uploadedBy: ctx.memberId, scanStatus: 'uploading', deletedAt: null },
      }),
    );
    if (!pending) throw new AppError(ErrorCode.notFound);
    const size = await this.storage.size(pending.storageKey);
    if (size !== pending.sizeBytes) {
      throw new AppError(ErrorCode.conflict, undefined, [
        { path: 'file', code: 'upload_incomplete' },
      ]);
    }
    return this.tenantDb.run(async (tx) => {
      const { count } = await tx.file.updateMany({
        where: { id, scanStatus: 'uploading' },
        data: { scanStatus: 'pending' },
      });
      if (count === 0) throw new AppError(ErrorCode.conflict);
      const { file, refs, can } = await this.load(tx, ctx, id);
      await this.timeline.add(tx, {
        type: 'file_added',
        ...timelineTargets(refs),
        source: { type: 'file', id },
        payload: { filename: file.filename },
      });
      await this.record(tx, 'file.uploaded', file);
      await this.outbox.record(tx, {
        eventType: DomainEventType.fileUploaded,
        entityType: 'file',
        entityId: id,
      });
      const [dto] = await this.toDto(tx, ctx, [file], can);
      return dto as FileDto;
    });
  }

  async download(id: string): Promise<{ url: string }> {
    const ctx = this.access.current();
    const file = await this.tenantDb.run(async (tx) => {
      const loaded = await this.load(tx, ctx, id);
      if (loaded.file.scanStatus !== 'clean') {
        throw new AppError(ErrorCode.conflict, undefined, [{ path: 'file', code: 'not_scanned' }]);
      }
      await this.record(tx, 'file.downloaded', loaded.file);
      return loaded.file;
    });
    return { url: await this.storage.presignDownload(file.storageKey, file) };
  }

  delete(id: string): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const { file, can } = await this.load(tx, ctx, id);
      if (file.uploadedBy !== ctx.memberId && !can.delete) throw new AppError(ErrorCode.forbidden);
      // El PDF de una propuesta y la evidencia de su aceptación son parte del registro (E6).
      const used = await tx.file.count({
        where: {
          id,
          OR: [{ proposalPdfs: { some: {} } }, { proposalEvidences: { some: {} } }],
        },
      });
      if (used > 0) {
        throw new AppError(ErrorCode.conflict, undefined, [
          { path: 'file', code: 'proposal_document' },
        ]);
      }
      await tx.file.update({
        where: { id },
        data: { deletedAt: this.clock.now(), deletedBy: ctx.memberId },
      });
      await this.record(tx, 'file.deleted', file);
    });
  }

  /** Deshace una eliminación propia. */
  restore(id: string): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const { file } = await this.load(tx, ctx, id, true);
      if (file.deletedBy !== ctx.memberId) throw new AppError(ErrorCode.forbidden);
      await tx.file.update({ where: { id }, data: { deletedAt: null, deletedBy: null } });
      await this.record(tx, 'file.restored', file);
    });
  }

  // ── Compartido con la línea de tiempo ────────────────────────
  /** Los restringidos: quien los subió o quien tiene `files.restricted` (docs/arquitectura.md §9.3). */
  visible(ctx: AccessContext): Prisma.FileWhereInput {
    const rule = this.access.restrictedFiles(ctx);
    return 'all' in rule ? {} : { OR: [{ visibility: 'normal' }, { uploadedBy: rule.uploadedBy }] };
  }

  /** Lo mismo para un archivo ya cargado. */
  canSee(ctx: AccessContext, file: Pick<File, 'visibility' | 'uploadedBy'>): boolean {
    if (file.visibility === 'normal') return true;
    const rule = this.access.restrictedFiles(ctx);
    return 'all' in rule || file.uploadedBy === rule.uploadedBy;
  }

  async toDto(tx: Tx, ctx: AccessContext, files: File[], can: LinkAccess): Promise<FileDto[]> {
    const members = await this.lookups.memberRefs(
      tx,
      files.map((f) => f.uploadedBy),
    );
    return files.map((f) => ({
      id: f.id,
      filename: f.filename,
      mimeType: f.mimeType,
      sizeBytes: f.sizeBytes,
      scanStatus: f.scanStatus,
      visibility: f.visibility,
      uploadedBy: members.get(f.uploadedBy) as MemberRef,
      createdAt: f.createdAt.toISOString(),
      canDelete: f.uploadedBy === ctx.memberId || can.delete,
    }));
  }

  // ── Trabajos ─────────────────────────────────────────────────
  private scan(job: Job): Promise<unknown> {
    const { organizationId, fileId } = job.data as ScanJob;
    const options = { organizationId };
    return requestContext.run(
      { requestId: `job:${job.id}`, actorType: 'system', organizationId },
      async () => {
        const file = await this.tenantDb.run(
          (tx) => tx.file.findFirst({ where: { id: fileId, scanStatus: 'pending' } }),
          options,
        );
        if (!file) return { skipped: true };
        const source = await this.storage.read(file.storageKey);
        const hash = createHash('sha256');
        const content = new PassThrough();
        source.on('error', (e) => content.destroy(e));
        source.on('data', (chunk: Buffer) => hash.update(chunk));
        source.pipe(content);
        let scanStatus: 'clean' | 'infected' | 'failed';
        try {
          scanStatus = await this.scanner.scan(content);
        } catch (error) {
          // Se reintenta; agotados los intentos queda como fallido y no puede descargarse.
          if (job.attemptsMade + 1 < (job.opts.attempts ?? 1)) throw error;
          this.logger.error({ fileId, err: error }, 'No se pudo analizar el archivo');
          scanStatus = 'failed';
        }
        await this.tenantDb.run(async (tx) => {
          await tx.file.update({
            where: { id: fileId },
            data: {
              scanStatus,
              ...(scanStatus === 'clean' && source.readableEnded
                ? { sha256: hash.digest('hex') }
                : {}),
            },
          });
          if (scanStatus === 'infected') {
            await this.audit.record(tx, {
              category: 'security',
              action: 'file.infected',
              entityType: 'file',
              entityId: fileId,
            });
          }
        }, options);
        if (scanStatus === 'infected') await this.storage.delete(file.storageKey);
        return { scanStatus };
      },
    );
  }

  /**
   * Elimina definitivamente subidas abandonadas, archivos y notas que superaron el plazo de la
   * papelera y los que quedaron sin registro al purgarlo. Primero el objeto y después la fila: si
   * algo falla, la siguiente pasada lo completa.
   */
  async cleanup(organizationId: string): Promise<{ files: number; notes: number }> {
    const now = this.clock.now().getTime();
    const expired = new Date(now - this.env.TRASH_RETENTION_DAYS * DAY_MS);
    const abandoned = new Date(now - DAY_MS);
    let files = 0;
    for (;;) {
      const rows = await this.tenantDb.run(
        (tx) =>
          tx.file.findMany({
            where: {
              OR: [
                { deletedAt: { lt: expired } },
                { links: { none: {} } },
                { scanStatus: 'uploading', createdAt: { lt: abandoned } },
              ],
              // Se van cuando se purga la propuesta que los usa.
              proposalPdfs: { none: {} },
              proposalEvidences: { none: {} },
            },
            take: BATCH,
          }),
        { organizationId },
      );
      for (const row of rows) await this.storage.delete(row.storageKey);
      await this.tenantDb.run(
        async (tx) => {
          const ids = rows.map((r) => r.id);
          await tx.timelineEntry.deleteMany({
            where: { sourceType: 'file', sourceId: { in: ids } },
          });
          await tx.file.deleteMany({ where: { id: { in: ids } } });
        },
        { organizationId },
      );
      files += rows.length;
      if (rows.length < BATCH) break;
    }
    const notes = await this.tenantDb.run(
      async (tx) => {
        const rows = await tx.note.findMany({
          where: { OR: [{ deletedAt: { lt: expired } }, { links: { none: {} } }] },
          select: { id: true },
        });
        const ids = rows.map((r) => r.id);
        await tx.timelineEntry.deleteMany({ where: { sourceType: 'note', sourceId: { in: ids } } });
        await tx.note.deleteMany({ where: { id: { in: ids } } });
        await tx.timelineEntry.deleteMany({ where: { links: { none: {} } } });
        return ids.length;
      },
      { organizationId, timeoutMs: 60_000 },
    );
    return { files, notes };
  }

  // ── Internos ─────────────────────────────────────────────────
  private async load(tx: Tx, ctx: AccessContext, id: string, deleted = false) {
    const row = await tx.file.findFirst({
      where: {
        id,
        deletedAt: deleted ? { not: null } : null,
        scanStatus: { not: 'uploading' },
      },
      include: { links: { select: { partyId: true, leadId: true, opportunityId: true } } },
    });
    if (!row) throw new AppError(ErrorCode.notFound);
    const { links, ...file } = row;
    const { visible, can } = await this.access.ofLinks(tx, ctx, links);
    if (visible.length === 0 || !this.canSee(ctx, file)) {
      throw new AppError(ErrorCode.notFound);
    }
    return { file, refs: linkRefs(links), can };
  }

  private record(tx: Tx, action: string, file: File): Promise<void> {
    return this.audit.record(tx, {
      category: 'data',
      action,
      entityType: 'file',
      entityId: file.id,
      context: { filename: file.filename, sizeBytes: file.sizeBytes },
    });
  }
}
