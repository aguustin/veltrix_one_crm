import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { IMPORT_ROWS_DAYS, type ImportCell, type ImportEntity } from '@crm/contracts';
import type { ImportJob, Prisma } from '@crm/db';
import { newId, type Clock } from '@crm/shared';
import type { Job } from 'bullmq';
import { CLOCK } from '../../core/clock/clock';
import { requestContext } from '../../core/context/request-context';
import { SystemDb } from '../../core/db/system-db';
import { writeBatch } from '../../core/db/write-batch';
import { TenantDb } from '../../core/db/tenant-db';
import type { Tx } from '../../core/db/prisma.service';
import { JobRegistry } from '../../core/queue/job-registry';
import { QueueName } from '../../core/queue/queues';
import { Scheduler } from '../../core/queue/scheduler';
import { AccessService } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import {
  FILE_SCANNER,
  OBJECT_STORAGE,
  type FileScanner,
  type ObjectStorage,
} from '../collaboration/storage';
import { Notifier } from '../notifications/notifier';
import { ImportRecords } from './import-records';
import { toCreate, type RowData, type RowDefaults } from './import-rows';
import { ImportValidator, saveErrors, type ImportPlan, type RawRow } from './import-validator';
import { countRows, IMPORT_STEPS, type ImportJobData } from './imports.service';
import { readSheet, UnreadableFile } from './read-sheet';

const CLEANUP_JOB = 'exchange.imports-cleanup';
const DAY_MS = 24 * 60 * 60 * 1000;
const INSERT = 1_000;
const CHECK = 500;
/** Filas por transacción. Si una falla, el grupo se repite de a una. */
const GROUP = 20;
/** Transacciones en paralelo: deja conexiones libres para el resto del worker. */
const LANES = 6;

interface WorkRow {
  id: string;
  data: RowData;
  targetId: string | null;
}
interface RowResult {
  id: string;
  status: 'created' | 'updated' | 'failed';
  targetId: string | null;
  errors: unknown[];
}

/**
 * Pasos de una importación en el worker. Todos pueden repetirse: si el proceso se corta, el
 * reintento sigue por las filas que faltan.
 */
@Injectable()
export class ImportsJobs implements OnModuleInit {
  private readonly logger = new Logger(ImportsJobs.name);

  constructor(
    private readonly jobs: JobRegistry,
    private readonly scheduler: Scheduler,
    private readonly systemDb: SystemDb,
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly validator: ImportValidator,
    private readonly records: ImportRecords,
    private readonly audit: AuditService,
    private readonly notifier: Notifier,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(FILE_SCANNER) private readonly scanner: FileScanner,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    const step = (name: string, handle: (id: string) => Promise<unknown>) =>
      this.jobs.register(QueueName.exchange, name, (job) => this.perform(job, handle));
    step(IMPORT_STEPS.analyze, (id) => this.analyze(id));
    step(IMPORT_STEPS.validate, (id) => this.validate(id));
    step(IMPORT_STEPS.run, (id) => this.run(id));
    step(IMPORT_STEPS.undo, (id) => this.undo(id));

    this.scheduler.register({
      id: 'imports-cleanup',
      queue: QueueName.maintenance,
      jobName: CLEANUP_JOB,
      everyMs: DAY_MS,
    });
    this.jobs.register(QueueName.maintenance, CLEANUP_JOB, () => this.cleanup());

    // Sólo la ve quien la hizo; el nombre del archivo no es un dato de otro usuario.
    this.notifier.registerImports(async (tx, ctx, ids) => {
      const rows = await tx.importJob.findMany({
        where: { id: { in: ids }, createdById: ctx.memberId },
        select: { id: true, filename: true },
      });
      return new Map(rows.map((r) => [r.id, { kind: 'import' as const, ...r }]));
    });
  }

  /** Corre con los permisos vigentes de quien la pidió. Todo lo que audita lleva `import:<id>`. */
  private async perform(job: Job, handle: (id: string) => Promise<unknown>): Promise<void> {
    const { organizationId, memberId, importId } = job.data as ImportJobData;
    const requestId = `${job.name === IMPORT_STEPS.undo ? 'import-undo' : 'import'}:${importId}`;
    await requestContext.run(
      { requestId, organizationId, memberId, actorType: 'member', actorId: memberId },
      async () => {
        try {
          await this.access.prepare();
          await handle(importId);
        } catch (error) {
          const final =
            error instanceof UnreadableFile || job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
          if (final) {
            await this.fail(
              importId,
              memberId,
              error instanceof UnreadableFile ? error.code : 'unexpected',
            );
          }
          if (!(error instanceof UnreadableFile)) throw error;
        }
      },
    );
  }

  // ── 1. Leer el archivo ───────────────────────────────────────
  async analyze(id: string): Promise<void> {
    const job = await this.load(id, 'analyzing');
    if (!job?.storageKey) return;
    if ((await this.scanner.scan(await this.storage.read(job.storageKey))) !== 'clean') {
      throw new UnreadableFile('infected');
    }
    const chunks: Buffer[] = [];
    for await (const chunk of await this.storage.read(job.storageKey)) {
      chunks.push(chunk as Buffer);
    }
    const data = await readSheet(Buffer.concat(chunks), job.filename, job.sheet);
    await this.tenantDb.run((tx) => tx.importRow.deleteMany({ where: { importId: id } }), {
      timeoutMs: 60_000,
    });
    const { organizationId } = job;
    for (let i = 0; i < data.rows.length; i += INSERT) {
      await this.tenantDb.run(
        (tx) =>
          tx.importRow.createMany({
            data: data.rows.slice(i, i + INSERT).map((r) => ({
              id: newId(),
              organizationId,
              importId: id,
              rowNumber: r.number,
              raw: r.cells as Prisma.InputJsonArray,
            })),
          }),
        { timeoutMs: 60_000 },
      );
    }
    await this.move(id, 'analyzing', 'mapping', (tx) =>
      this.counted(tx, id, { sheets: data.sheets, headers: data.headers }),
    );
  }

  // ── 2. Validar ───────────────────────────────────────────────
  async validate(id: string): Promise<void> {
    const job = await this.load(id, 'validating');
    if (!job) return;
    const ctx = this.access.current();
    const plan = await this.validator.plan(job);
    const seen = { match: new Set<string>(), taxId: new Set<string>() };
    let after = 0;
    for (;;) {
      const done = await this.tenantDb.run(
        async (tx) => {
          const rows = await tx.importRow.findMany({
            where: { importId: id, rowNumber: { gt: after } },
            orderBy: { rowNumber: 'asc' },
            take: CHECK,
            select: { id: true, rowNumber: true, raw: true },
          });
          if (rows.length === 0) return true;
          after = rows.at(-1)?.rowNumber as number;
          const checked = await this.validator.check(
            tx,
            ctx,
            plan,
            rows.map((r): RawRow => ({ ...r, raw: r.raw as ImportCell[] })),
            seen,
          );
          await tx.$executeRaw`
            UPDATE import_row r
               SET status = x.status::import_row_status, normalized = x.data, errors = x.errors,
                   target_id = x.target
              FROM jsonb_to_recordset(${JSON.stringify(
                checked.map((c) => ({
                  id: c.id,
                  status: c.status,
                  data: c.data,
                  errors: c.errors,
                  target: c.targetId,
                })),
              )}::jsonb) AS x(id uuid, status text, data jsonb, errors jsonb, target uuid)
             WHERE r.id = x.id`;
          return false;
        },
        { timeoutMs: 60_000 },
      );
      if (done) break;
    }
    await this.move(id, 'validating', 'ready', (tx) => this.counted(tx, id));
  }

  // ── 3. Ejecutar ──────────────────────────────────────────────
  async run(id: string): Promise<void> {
    const job = await this.load(id, 'running');
    if (!job) return;
    const plan = await this.validator.plan(job);
    const options = job.options as { ownerId?: string; teamId?: string; tagId?: string };
    const defaults: RowDefaults = {
      ownerId: options.ownerId ?? undefined,
      teamId: options.teamId ?? undefined,
      tagId: options.tagId ?? undefined,
    };
    let after = 0;
    let stopped = false;
    for (;;) {
      const batch = await this.tenantDb.run(async (tx) => {
        const current = await tx.importJob.findFirst({ where: { id }, select: { status: true } });
        if (current?.status !== 'running') return null;
        return tx.importRow.findMany({
          where: {
            importId: id,
            status: { in: ['create', 'update'] },
            rowNumber: { gt: after },
          },
          orderBy: { rowNumber: 'asc' },
          take: GROUP * LANES * 5,
          select: { id: true, rowNumber: true, normalized: true, targetId: true },
        });
      });
      // Cancelada: lo ya importado queda.
      stopped = batch === null;
      if (!batch || batch.length === 0) break;
      after = batch.at(-1)?.rowNumber as number;
      const groups: WorkRow[][] = [];
      for (let i = 0; i < batch.length; i += GROUP) {
        groups.push(
          batch.slice(i, i + GROUP).map((r) => ({
            id: r.id,
            data: r.normalized as unknown as RowData,
            targetId: r.targetId,
          })),
        );
      }
      await this.lanes(groups, (rows) => this.saveGroup(plan, rows, defaults));
    }
    if (stopped) {
      await this.tenantDb.run(async (tx) => {
        await tx.importJob.update({ where: { id }, data: await this.counted(tx, id) });
      });
      return;
    }
    await this.move(id, 'running', 'completed', async (tx) => {
      const data = await this.counted(tx, id, { finishedAt: this.clock.now() });
      await this.record(tx, 'import.completed', job, data.counts as Prisma.InputJsonObject);
      await this.notify(tx, job, 'import_finished');
      return data;
    });
  }

  /** Un grupo por transacción; si alguna fila falla, se guardan de a una para aislarla. */
  private async saveGroup(plan: ImportPlan, rows: WorkRow[], defaults: RowDefaults): Promise<void> {
    try {
      await this.tenantDb.run(
        async (tx) => {
          // Auditoría, eventos y línea de tiempo del grupo se insertan juntos al final.
          const results = await writeBatch.run(tx, async () => {
            const out: RowResult[] = [];
            for (const row of rows) out.push(await this.save(tx, plan, row, defaults));
            return out;
          });
          await this.mark(tx, results);
        },
        { timeoutMs: 60_000 },
      );
    } catch (error) {
      if (rows.length === 1) {
        const [row] = rows as [WorkRow];
        const errors = saveErrors(error, plan.reader);
        if (errors.some((e) => e.code === 'unexpected')) {
          this.logger.warn({ err: error, rowId: row.id }, 'Fila de importación no guardada');
        }
        await this.tenantDb.run((tx) =>
          this.mark(tx, [{ id: row.id, status: 'failed', targetId: null, errors }]),
        );
        return;
      }
      for (const row of rows) await this.saveGroup(plan, [row], defaults);
    }
  }

  private async save(
    tx: Tx,
    plan: ImportPlan,
    row: WorkRow,
    defaults: RowDefaults,
  ): Promise<RowResult> {
    const ctx = this.access.current();
    const clock = { timezone: plan.catalog.timezone, now: this.clock.now() };
    const { entity } = plan;
    let targetId = row.targetId;
    if (targetId) {
      await this.records.update(tx, ctx, entity, targetId, row.data, defaults.tagId, clock);
    } else {
      const made = toCreate(entity, row.data, defaults, clock);
      if ('errors' in made) {
        return {
          id: row.id,
          status: 'failed',
          targetId: null,
          errors: made.errors.map((e) => ({ header: plan.reader.headerOf(e.field), code: e.code })),
        };
      }
      targetId = await this.records.create(tx, ctx, made.ok);
    }
    if (row.data.externalId) {
      await this.records.remember(tx, entity, targetId, row.data.externalId);
    }
    return {
      id: row.id,
      status: row.targetId ? 'updated' : 'created',
      targetId,
      errors: [],
    };
  }

  private mark(tx: Tx, rows: RowResult[]) {
    return tx.$executeRaw`
      UPDATE import_row r
         SET status = x.status::import_row_status, target_id = x.target, errors = x.errors
        FROM jsonb_to_recordset(${JSON.stringify(
          rows.map((r) => ({ id: r.id, status: r.status, target: r.targetId, errors: r.errors })),
        )}::jsonb) AS x(id uuid, status text, target uuid, errors jsonb)
       WHERE r.id = x.id`;
  }

  // ── 4. Deshacer ──────────────────────────────────────────────
  async undo(id: string): Promise<void> {
    const job = await this.load(id, 'reverting');
    if (!job) return;
    const ctx = this.access.current();
    const entity = job.entityType as ImportEntity;
    // De la última a la primera: lo que depende de otra fila se elimina antes.
    let before = Number.MAX_SAFE_INTEGER;
    for (;;) {
      const batch = await this.tenantDb.run((tx) =>
        tx.importRow.findMany({
          where: {
            importId: id,
            status: 'created',
            targetId: { not: null },
            rowNumber: { lt: Math.min(before, 2_147_483_647) },
          },
          orderBy: { rowNumber: 'desc' },
          take: LANES * 50,
          select: { id: true, rowNumber: true, targetId: true },
        }),
      );
      if (batch.length === 0) break;
      before = batch.at(-1)?.rowNumber as number;
      await this.lanes(batch, (row) =>
        this.tenantDb.run(
          async (tx) => {
            const result = await this.records.undo(
              tx,
              ctx,
              entity,
              row.targetId as string,
              `import:${id}`,
            );
            await tx.importRow.update({
              where: { id: row.id },
              data:
                result === 'modified'
                  ? { errors: [{ header: null, code: 'kept_modified' }] }
                  : { status: 'reverted' },
            });
          },
          { timeoutMs: 30_000 },
        ),
      );
    }
    await this.move(id, 'reverting', 'reverted', async (tx) => {
      const data = await this.counted(tx, id, { revertedAt: this.clock.now() });
      await this.record(tx, 'import.reverted', job, data.counts as Prisma.InputJsonObject);
      await this.notify(tx, job, 'import_reverted');
      return data;
    });
  }

  // ── Mantenimiento ────────────────────────────────────────────
  /** Borra el archivo y las filas a los 30 días; el registro y la auditoría se conservan. */
  async cleanup(): Promise<{ purged: number }> {
    const now = this.clock.now();
    const limit = new Date(now.getTime() - IMPORT_ROWS_DAYS * DAY_MS);
    let purged = 0;
    for (const { id: organizationId } of await this.systemDb.listOrganizations()) {
      const run = <T>(fn: (tx: Tx) => Promise<T>) =>
        this.tenantDb.run(fn, { organizationId, timeoutMs: 60_000 });
      const old = await run((tx) =>
        tx.importJob.findMany({
          where: {
            rowsPurgedAt: null,
            OR: [
              { createdAt: { lt: limit } },
              // Subidas abandonadas.
              { status: 'uploading', createdAt: { lt: new Date(now.getTime() - DAY_MS) } },
            ],
          },
          select: { id: true, storageKey: true, status: true },
        }),
      );
      for (const job of old) {
        if (job.storageKey) {
          await this.storage.delete(job.storageKey);
          for (const format of ['csv', 'xlsx']) {
            await this.storage.delete(`${organizationId}/imports/${job.id}-errors.${format}`);
          }
        }
        await run(async (tx) => {
          await tx.importRow.deleteMany({ where: { importId: job.id } });
          await tx.importJob.update({
            where: { id: job.id },
            data: {
              rowsPurgedAt: now,
              storageKey: null,
              ...(['uploading', 'mapping', 'ready'].includes(job.status)
                ? { status: 'cancelled' }
                : {}),
            },
          });
        });
        purged += 1;
      }
    }
    return { purged };
  }

  // ── Interno ──────────────────────────────────────────────────
  private async lanes<T>(items: T[], work: (item: T) => Promise<void>): Promise<void> {
    const pending = [...items];
    await Promise.all(
      Array.from({ length: LANES }, async () => {
        for (let next = pending.shift(); next !== undefined; next = pending.shift()) {
          await work(next);
        }
      }),
    );
  }

  /** null si ya no está en ese paso (se canceló o el trabajo es repetido). */
  private load(id: string, status: ImportJob['status']): Promise<ImportJob | null> {
    return this.tenantDb.run((tx) => tx.importJob.findFirst({ where: { id, status } }));
  }

  private async counted(
    tx: Tx,
    id: string,
    data: Prisma.ImportJobUncheckedUpdateInput = {},
  ): Promise<Prisma.ImportJobUncheckedUpdateInput> {
    return { ...data, counts: await countRows(tx, id) };
  }

  private async move(
    id: string,
    from: ImportJob['status'],
    to: ImportJob['status'],
    prepare: (tx: Tx) => Promise<Prisma.ImportJobUncheckedUpdateInput>,
  ): Promise<void> {
    await this.tenantDb.run(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM import_job WHERE id = ${id}::uuid FOR UPDATE`;
        const current = await tx.importJob.count({ where: { id, status: from } });
        if (current === 0) return;
        await tx.importJob.update({ where: { id }, data: { ...(await prepare(tx)), status: to } });
      },
      { timeoutMs: 60_000 },
    );
  }

  private async fail(id: string, memberId: string, error: string): Promise<void> {
    await this.tenantDb.run(async (tx) => {
      const job = await tx.importJob.findFirst({
        where: { id, status: { in: ['analyzing', 'validating', 'running', 'reverting'] } },
      });
      if (!job) return;
      const now = this.clock.now();
      await tx.importJob.update({
        where: { id },
        data: await this.counted(tx, id, {
          status: 'failed',
          error,
          // El plazo para deshacer se cuenta desde que terminó de importar.
          finishedAt: job.finishedAt ?? now,
        }),
      });
      if (job.startedAt) {
        await this.record(tx, 'import.failed', job, { error });
        if (job.createdById === memberId) await this.notify(tx, job, 'import_failed');
      }
    });
  }

  private record(tx: Tx, action: string, job: ImportJob, context: Prisma.InputJsonObject) {
    return this.audit.record(tx, {
      category: 'data_exchange',
      action,
      entityType: 'import',
      entityId: job.id,
      context: { entity: job.entityType, filename: job.filename, ...context },
    });
  }

  private notify(tx: Tx, job: ImportJob, titleKey: string): Promise<boolean> {
    return this.notifier.notify(tx, {
      type: 'import_finished',
      titleKey,
      recipientId: job.createdById,
      importId: job.id,
      dedupeKey: `${titleKey}:${job.id}:${this.clock.now().getTime()}`,
    });
  }
}
