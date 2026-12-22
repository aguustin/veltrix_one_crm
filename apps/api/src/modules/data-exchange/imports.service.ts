import { Inject, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  IMPORT_MATCH_KEYS,
  IMPORT_UNDO_DAYS,
  type ConfigureImport,
  type CreateImport,
  type ImportCell,
  type ImportDto,
  type ImportEntity,
  type ImportError,
  type ImportField,
  type ImportMapping,
  type ImportPage,
  type ImportRowDto,
  type ImportRowPage,
  type ImportRowQuery,
  type ImportTemplateDto,
  type MemberRef,
  type RunImport,
  type SaveImportTemplate,
} from '@crm/contracts';
import type { ImportJob, ImportRow, ImportStatus, Member, Prisma } from '@crm/db';
import { translate, type Locale } from '@crm/i18n';
import { newId, normalizeText, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { requestContext } from '../../core/context/request-context';
import { keyset } from '../../core/db/keyset';
import type { Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { QueueService } from '../../core/queue/queue.service';
import { jobId, QueueName } from '../../core/queue/queues';
import { AccessService, type AccessContext } from '../access/access.service';
import { AuditService, diff } from '../audit/audit.service';
import { OBJECT_STORAGE, type ObjectStorage } from '../collaboration/storage';
import { IMPORT_PERMISSIONS, importFields, toFieldDto } from './import-fields';
import { invalidRow as invalid } from './import-records';
import { ImportValidator } from './import-validator';
import { writeSheet } from './sheet';

export const IMPORT_STEPS = {
  analyze: 'exchange.import-analyze',
  validate: 'exchange.import-validate',
  run: 'exchange.import-run',
  undo: 'exchange.import-undo',
} as const;
export interface ImportJobData {
  organizationId: string;
  memberId: string;
  importId: string;
}

const MIME = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
} as const;
const DAY_MS = 24 * 60 * 60 * 1000;
const LIVE: ImportStatus[] = ['analyzing', 'validating', 'running', 'reverting'];
/** Con más errores que esto, el reporte sale en CSV: un XLSX grande demora la respuesta. */
const REPORT_XLSX_ROWS = 5_000;

type Job = ImportJob & { createdBy: Member };
export type Counts = ImportDto['counts'];
export const NO_COUNTS: Counts = {
  total: 0,
  pending: 0,
  create: 0,
  update: 0,
  invalid: 0,
  skipped: 0,
  created: 0,
  updated: 0,
  failed: 0,
  reverted: 0,
};

export async function countRows(tx: Tx, importId: string): Promise<Counts> {
  const groups = await tx.importRow.groupBy({ by: ['status'], where: { importId }, _count: true });
  const counts = { ...NO_COUNTS };
  for (const g of groups) {
    counts[g.status] = g._count;
    counts.total += g._count;
  }
  return counts;
}

/** Importación (docs/ux-ui.md §7.19): cada paso largo corre en el worker (imports.jobs.ts). */
@Injectable()
export class ImportsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly validator: ImportValidator,
    private readonly audit: AuditService,
    private readonly queues: QueueService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  // ── Asistente ────────────────────────────────────────────────
  async fields(entity: ImportEntity, locale: Locale): Promise<{ items: ImportField[] }> {
    this.assertEntity(this.access.current(), entity);
    const { catalog, specs } = await this.validator.catalog(entity);
    return { items: specs.map((s) => toFieldDto(s, catalog, locale)) };
  }

  async create(input: CreateImport) {
    const ctx = this.access.current();
    this.assertEntity(ctx, input.entity);
    const organizationId = requestContext.require().organizationId as string;
    const id = newId();
    const extension = /\.csv$/i.test(input.filename) ? 'csv' : 'xlsx';
    const storageKey = `${organizationId}/imports/${id}.${extension}`;
    const job = await this.tenantDb.run((tx) =>
      tx.importJob.create({
        data: {
          id,
          organizationId,
          createdById: ctx.memberId,
          entityType: input.entity,
          status: 'uploading',
          filename: input.filename,
          sizeBytes: input.sizeBytes,
          storageKey,
          createdAt: this.clock.now(),
        },
        include: { createdBy: true },
      }),
    );
    const upload = await this.storage.presignUpload(storageKey, {
      filename: input.filename,
      mimeType: MIME[extension],
      sizeBytes: input.sizeBytes,
    });
    return { import: this.dto(ctx, job, NO_COUNTS), upload };
  }

  /** El archivo terminó de subir: se analiza y se leen sus filas. */
  async complete(id: string): Promise<ImportDto> {
    const job = await this.tenantDb.run((tx) => this.load(tx, id, ['uploading']));
    const size = await this.storage.size(job.storageKey as string);
    if (size !== job.sizeBytes) {
      throw new AppError(ErrorCode.conflict, undefined, [
        { path: 'file', code: 'upload_incomplete' },
      ]);
    }
    return this.advance(id, ['uploading'], 'analyze', 'analyzing');
  }

  selectSheet(id: string, sheet: number): Promise<ImportDto> {
    return this.advance(id, ['mapping', 'ready'], 'analyze', 'analyzing', async (_tx, job) => {
      if (!(job.sheets as unknown[])[sheet]) throw invalid('sheet', 'not_found');
      return { sheet, mapping: undefined };
    });
  }

  async configure(id: string, input: ConfigureImport): Promise<ImportDto> {
    const job = await this.tenantDb.run((tx) => this.load(tx, id));
    const entity = job.entityType as ImportEntity;
    const ctx = this.access.current();
    const needs = IMPORT_PERMISSIONS[entity];
    if (
      (input.strategy !== 'update' && !this.access.has(ctx, needs.create)) ||
      (input.strategy !== 'create' && !this.access.has(ctx, needs.edit))
    ) {
      throw new AppError(ErrorCode.forbidden);
    }
    const { catalog } = await this.validator.catalog(entity);
    const specs = importFields(entity, catalog.lookups);
    const headers = new Set(job.headers as string[]);
    const { fields } = input.mapping;
    for (const [key, { header }] of Object.entries(fields)) {
      if (!specs.some((s) => s.key === key) || !headers.has(header))
        throw invalid(key, 'not_found');
    }
    if (input.strategy !== 'update') {
      const missing = specs.find((s) => s.required && !fields[s.key]);
      if (missing) throw invalid(missing.key, 'required');
      const named = [
        'fullName',
        'firstName',
        ...(entity === 'leads' ? ['lastName', 'companyName'] : []),
      ];
      if ((entity === 'people' || entity === 'leads') && !named.some((k) => fields[k])) {
        throw invalid('fullName', 'required');
      }
    }
    const { matchBy } = input;
    if (matchBy) {
      if (!IMPORT_MATCH_KEYS[entity].includes(matchBy)) throw invalid('matchBy', 'invalid');
      // El dominio también puede salir del sitio web.
      if (!fields[matchBy] && !(matchBy === 'domain' && fields.website)) {
        throw invalid('matchBy', 'not_mapped');
      }
    }
    return this.advance(id, ['mapping', 'ready'], 'validate', 'validating', async () => ({
      mapping: input.mapping as unknown as Prisma.InputJsonObject,
      matchBy,
      strategy: input.strategy,
      skipEmpty: input.skipEmpty,
    }));
  }

  /** Valores distintos de una columna, para vincularlos con las opciones de una lista. */
  values(id: string, header: string): Promise<{ items: string[] }> {
    return this.tenantDb.run(async (tx) => {
      const job = await this.load(tx, id);
      const index = (job.headers as string[]).indexOf(header);
      if (index < 0) throw invalid('header', 'not_found');
      const rows = await tx.$queryRaw<{ value: string }[]>`
        SELECT raw ->> ${index}::int AS value, count(*) AS n FROM import_row
         WHERE import_id = ${id}::uuid AND raw ->> ${index}::int IS NOT NULL
         GROUP BY 1 ORDER BY n DESC, 1 LIMIT 200`;
      return { items: rows.map((r) => r.value) };
    });
  }

  rows(id: string, query: ImportRowQuery): Promise<ImportRowPage> {
    return this.tenantDb.run(async (tx) => {
      await this.load(tx, id);
      const rows = await tx.importRow.findMany({
        where: {
          importId: id,
          rowNumber: { gt: query.after },
          ...(query.status ? { status: query.status } : {}),
        },
        orderBy: { rowNumber: 'asc' },
        take: query.limit + 1,
      });
      const items = rows.slice(0, query.limit);
      return {
        items: items.map(toRow),
        next: rows.length > query.limit ? (items.at(-1)?.rowNumber ?? null) : null,
      };
    });
  }

  /** Corrige celdas en la previsualización y vuelve a validar la fila. */
  async fixRow(id: string, rowId: string, values: Record<string, string>): Promise<ImportRowDto> {
    const ctx = this.access.current();
    const job = await this.tenantDb.run((tx) => this.load(tx, id, ['ready']));
    const headers = job.headers as string[];
    const plan = await this.validator.plan(job);
    return this.tenantDb.run(async (tx) => {
      await this.lock(tx, id);
      await this.load(tx, id, ['ready']);
      const row = await tx.importRow.findFirst({ where: { id: rowId, importId: id } });
      if (!row) throw new AppError(ErrorCode.notFound);
      const raw = [...(row.raw as ImportCell[])];
      for (const [header, value] of Object.entries(values)) {
        const index = headers.indexOf(header);
        if (index < 0) throw invalid(header, 'not_found');
        raw[index] = value.trim() || null;
      }
      const read = plan.reader.read(raw).data;
      const taxId = typeof read.fields.taxId === 'string' ? read.fields.taxId : null;
      const others = await tx.$queryRaw<{ match: string | null; tax: string | null }[]>`
        SELECT normalized ->> 'match' AS match, normalized -> 'fields' ->> 'taxId' AS tax
          FROM import_row
         WHERE import_id = ${id}::uuid AND id <> ${rowId}::uuid AND status IN ('create', 'update')
           AND (normalized ->> 'match' = ${read.match ?? null}
                OR normalized -> 'fields' ->> 'taxId' = ${taxId})
         LIMIT 10`;
      const same = { match: new Set<string>(), taxId: new Set<string>() };
      for (const o of others) {
        if (o.match && o.match === read.match) same.match.add(o.match);
        if (o.tax) same.taxId.add(o.tax.toUpperCase().replace(/[^A-Z0-9]/g, ''));
      }
      const [checked] = await this.validator.check(
        tx,
        ctx,
        plan,
        [{ id: rowId, rowNumber: row.rowNumber, raw }],
        same,
      );
      if (!checked) throw new AppError(ErrorCode.internal);
      const saved = await tx.importRow.update({
        where: { id: rowId },
        data: {
          raw: raw as Prisma.InputJsonArray,
          normalized: checked.data as unknown as Prisma.InputJsonObject,
          status: checked.status,
          errors: checked.errors as unknown as Prisma.InputJsonArray,
          targetId: checked.targetId,
        },
      });
      return toRow(saved);
    });
  }

  run(id: string, input: RunImport): Promise<ImportDto> {
    const ctx = this.access.current();
    return this.advance(id, ['ready'], 'run', 'running', async (tx, job) => {
      const entity = job.entityType as ImportEntity;
      const counts = await countRows(tx, id);
      if (counts.create + counts.update === 0) throw invalid('rows', 'nothing_to_import');
      if (
        input.ownerId &&
        input.ownerId !== ctx.memberId &&
        !this.access.has(ctx, IMPORT_PERMISSIONS[entity].assign)
      ) {
        throw new AppError(ErrorCode.forbidden);
      }
      if (input.ownerId) {
        const n = await tx.member.count({ where: { id: input.ownerId, status: 'active' } });
        if (n === 0) throw invalid('ownerId', 'not_found');
      }
      if (input.teamId) {
        const n = await tx.team.count({ where: { id: input.teamId, isActive: true } });
        if (n === 0) throw invalid('teamId', 'not_found');
      }
      const tag = entity === 'activities' || !input.tag ? null : await this.tag(tx, ctx, input.tag);
      return {
        startedAt: this.clock.now(),
        options: {
          ownerId: input.ownerId ?? null,
          teamId: input.teamId ?? null,
          tag: tag?.name ?? null,
          tagId: tag?.id ?? null,
        },
      };
    });
  }

  /** Antes de ejecutar la descarta; en ejecución la detiene y conserva lo ya importado. */
  cancel(id: string): Promise<ImportDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.lock(tx, id);
      const job = await this.load(tx, id, ['uploading', 'mapping', 'ready', 'running']);
      const counts = await countRows(tx, id);
      const saved = await tx.importJob.update({
        where: { id },
        data: { status: 'cancelled', counts, finishedAt: this.clock.now() },
        include: { createdBy: true },
      });
      if (job.status === 'running') {
        await this.record(tx, 'import.cancelled', id, { entity: job.entityType, ...counts });
      }
      return this.dto(ctx, saved, counts);
    });
  }

  /** D21: elimina lo creado que nadie modificó, dentro de los 7 días. */
  undo(id: string): Promise<ImportDto> {
    const ctx = this.access.current();
    return this.advance(
      id,
      ['completed', 'cancelled', 'failed'],
      'undo',
      'reverting',
      (_tx, job) => {
        if (!this.canUndo(ctx, job, job.counts as Counts)) throw new AppError(ErrorCode.forbidden);
        return Promise.resolve({});
      },
    );
  }

  // ── Historial ────────────────────────────────────────────────
  list(cursor: string | undefined, limit: number): Promise<ImportPage> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const page = keyset([{ field: 'createdAt', dir: 'desc', date: true }], cursor, limit);
      const rows = await tx.importJob.findMany({
        where: {
          AND: [
            this.seesAll(ctx) ? {} : { createdById: ctx.memberId },
            { status: { not: 'uploading' } },
            (page.where ?? {}) as Prisma.ImportJobWhereInput,
          ],
        },
        orderBy: page.orderBy as Prisma.ImportJobOrderByWithRelationInput[],
        take: page.take,
        include: { createdBy: true },
      });
      const { items, nextCursor } = page.page(rows);
      return {
        nextCursor,
        items: items.map((j) => this.dto(ctx, j, { ...NO_COUNTS, ...(j.counts as object) })),
      };
    });
  }

  get(id: string): Promise<ImportDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const job = await this.load(tx, id);
      return this.detail(tx, ctx, job);
    });
  }

  /** Filas con error u omitidas, con sus datos originales y el motivo. */
  async errorReport(id: string, locale: Locale): Promise<{ url: string }> {
    const { job, rows } = await this.tenantDb.run(
      async (tx) => ({
        job: await this.load(tx, id),
        rows: await tx.importRow.findMany({
          where: {
            importId: id,
            OR: [
              { status: { in: ['invalid', 'skipped', 'failed'] } },
              { status: 'created', errors: { not: [] } },
            ],
          },
          orderBy: { rowNumber: 'asc' },
        }),
      }),
      { timeoutMs: 60_000 },
    );
    if (rows.length === 0) throw new AppError(ErrorCode.notFound);
    const t = (key: string) => translate(locale, `exchange.import.${key}`);
    const reason = (e: ImportError) => {
      const text = errorText(locale, e.code);
      return e.header ? `${e.header}: ${text}` : text;
    };
    const headers = [t('rowNumber'), ...(job.headers as string[]), t('reason')];
    const format = rows.length > REPORT_XLSX_ROWS ? 'csv' : 'xlsx';
    const body = await writeSheet(
      format,
      headers,
      rows.map((r) => [
        r.rowNumber,
        ...(r.raw as ImportCell[]).map((c) => (typeof c === 'boolean' ? String(c) : c)),
        (r.errors as unknown as ImportError[]).map(reason).join('; '),
      ]),
      t('errorSheet'),
    );
    const filename = `${t('errorSheet')} - ${job.filename.replace(/\.[^.]+$/, '')}.${format}`;
    const key = `${job.organizationId}/imports/${id}-errors.${format}`;
    const file = { filename, mimeType: MIME[format] };
    await this.storage.put(key, body, file);
    return { url: await this.storage.presignDownload(key, file) };
  }

  // ── Plantillas de mapeo ──────────────────────────────────────
  templates(entity: ImportEntity): Promise<{ items: ImportTemplateDto[] }> {
    const { memberId } = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.importMappingTemplate.findMany({
        where: { ownerId: memberId, entityType: entity },
        orderBy: { name: 'asc' },
      });
      return {
        items: rows.map((r) => ({
          id: r.id,
          entity,
          name: r.name,
          mapping: r.mapping as unknown as ImportMapping,
        })),
      };
    });
  }

  /** Con el mismo nombre, reemplaza la anterior. */
  saveTemplate(input: SaveImportTemplate): Promise<ImportTemplateDto> {
    const ctx = this.access.current();
    this.assertEntity(ctx, input.entity);
    const organizationId = requestContext.require().organizationId as string;
    const key = {
      organizationId,
      ownerId: ctx.memberId,
      entityType: input.entity,
      name: input.name,
    };
    const mapping = input.mapping as unknown as Prisma.InputJsonObject;
    return this.tenantDb.run(async (tx) => {
      const saved = await tx.importMappingTemplate.upsert({
        where: { organizationId_ownerId_entityType_name: key },
        create: { id: newId(), ...key, mapping, createdAt: this.clock.now() },
        update: { mapping },
      });
      return { id: saved.id, entity: input.entity, name: saved.name, mapping: input.mapping };
    });
  }

  deleteTemplate(id: string): Promise<void> {
    const { memberId } = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const { count } = await tx.importMappingTemplate.deleteMany({
        where: { id, ownerId: memberId },
      });
      if (count === 0) throw new AppError(ErrorCode.notFound);
    });
  }

  // ── Interno ──────────────────────────────────────────────────
  private assertEntity(ctx: AccessContext, entity: ImportEntity): void {
    if (!this.access.has(ctx, IMPORT_PERMISSIONS[entity].import)) {
      throw new AppError(ErrorCode.forbidden);
    }
  }

  /** El administrador ve todas las importaciones; los demás, las propias. */
  private seesAll(ctx: AccessContext): boolean {
    return this.access.has(ctx, 'settings.organization.manage');
  }

  private lock(tx: Tx, id: string) {
    return tx.$queryRaw`SELECT id FROM import_job WHERE id = ${id}::uuid FOR UPDATE`;
  }

  private async load(tx: Tx, id: string, statuses?: ImportStatus[]): Promise<Job> {
    const ctx = this.access.current();
    const job = await tx.importJob.findFirst({
      where: { id, ...(this.seesAll(ctx) ? {} : { createdById: ctx.memberId }) },
      include: { createdBy: true },
    });
    if (!job) throw new AppError(ErrorCode.notFound);
    if (statuses) {
      // El permiso pudo cambiar desde que empezó.
      this.assertEntity(ctx, job.entityType as ImportEntity);
      if (!statuses.includes(job.status)) throw new AppError(ErrorCode.conflict);
    }
    return job;
  }

  /** Pasa al siguiente estado y encola su trabajo. Dos pedidos simultáneos: gana el primero. */
  private async advance(
    id: string,
    from: ImportStatus[],
    step: keyof typeof IMPORT_STEPS,
    to: ImportStatus,
    prepare?: (tx: Tx, job: Job) => Promise<Prisma.ImportJobUncheckedUpdateInput>,
  ): Promise<ImportDto> {
    const ctx = this.access.current();
    const { dto, organizationId } = await this.tenantDb.run(async (tx) => {
      await this.lock(tx, id);
      const job = await this.load(tx, id, from);
      const data = (await prepare?.(tx, job)) ?? {};
      const saved = await tx.importJob.update({
        where: { id },
        data: { ...data, status: to, error: null },
        include: { createdBy: true },
      });
      return { dto: await this.detail(tx, ctx, saved), organizationId: job.organizationId };
    });
    const data: ImportJobData = { organizationId, memberId: ctx.memberId, importId: id };
    await this.queues.get(QueueName.exchange).add(IMPORT_STEPS[step], data, {
      // Cada paso puede repetirse (cambiar el mapeo): el id incluye el momento.
      jobId: jobId('import', step, id, String(this.clock.now().getTime())),
      attempts: 3,
      backoff: { type: 'fixed', delay: 5_000 },
    });
    return dto;
  }

  private async tag(tx: Tx, ctx: AccessContext, name: string) {
    const all = await tx.tag.findMany({ select: { id: true, name: true } });
    const found = all.find((t) => normalizeText(t.name) === normalizeText(name));
    if (found) return found;
    const created = await tx.tag.create({
      data: {
        id: newId(),
        organizationId: requestContext.require().organizationId as string,
        name,
        color: 'gray',
        createdBy: ctx.memberId,
        updatedBy: ctx.memberId,
      },
    });
    await this.audit.record(tx, {
      category: 'administration',
      action: 'tag.created',
      entityType: 'tag',
      entityId: created.id,
      changes: diff({}, { name }),
    });
    return created;
  }

  private record(tx: Tx, action: string, id: string, context: Prisma.InputJsonObject) {
    return this.audit.record(tx, {
      category: 'data_exchange',
      action,
      entityType: 'import',
      entityId: id,
      context,
    });
  }

  private async detail(tx: Tx, ctx: AccessContext, job: Job): Promise<ImportDto> {
    const live = job.rowsPurgedAt === null;
    const counts = live ? await countRows(tx, job.id) : { ...NO_COUNTS, ...(job.counts as object) };
    const sample =
      live && job.status === 'mapping'
        ? await tx.importRow.findMany({
            where: { importId: job.id },
            orderBy: { rowNumber: 'asc' },
            take: 5,
            select: { raw: true },
          })
        : [];
    return {
      ...this.dto(ctx, job, counts),
      sample: sample.map((r) => r.raw as ImportCell[]),
    };
  }

  private undoUntil(job: ImportJob): Date | null {
    const at = job.finishedAt ?? null;
    return at && new Date(at.getTime() + IMPORT_UNDO_DAYS * DAY_MS);
  }

  private canUndo(ctx: AccessContext, job: ImportJob, counts: Counts): boolean {
    const until = this.undoUntil(job);
    const needs = IMPORT_PERMISSIONS[job.entityType as ImportEntity];
    return (
      ['completed', 'cancelled', 'failed'].includes(job.status) &&
      job.startedAt !== null &&
      counts.created > 0 &&
      until !== null &&
      until > this.clock.now() &&
      this.access.has(ctx, needs.import) &&
      this.access.has(ctx, needs.delete)
    );
  }

  private dto(ctx: AccessContext, job: Job, counts: Counts): ImportDto {
    const { tag, tagId } = job.options as { tag?: string | null; tagId?: string | null };
    const until = this.undoUntil(job);
    const createdBy: MemberRef = {
      id: job.createdBy.id,
      name: job.createdBy.displayName,
      avatarUrl: job.createdBy.avatarUrl,
      isActive: job.createdBy.status === 'active',
    };
    return {
      id: job.id,
      entity: job.entityType as ImportEntity,
      filename: job.filename,
      status: job.status,
      createdBy,
      createdAt: job.createdAt.toISOString(),
      startedAt: job.startedAt?.toISOString() ?? null,
      finishedAt: LIVE.includes(job.status) ? null : (job.finishedAt?.toISOString() ?? null),
      revertedAt: job.revertedAt?.toISOString() ?? null,
      sheets: job.sheets as ImportDto['sheets'],
      sheet: job.sheet,
      headers: job.headers as string[],
      sample: [],
      mapping: (job.mapping as unknown as ImportMapping) ?? null,
      matchBy: job.matchBy as ImportDto['matchBy'],
      strategy: job.strategy as ImportDto['strategy'],
      skipEmpty: job.skipEmpty,
      tag: tag ?? null,
      tagId: tagId ?? null,
      counts,
      error: job.error,
      canUndo: this.canUndo(ctx, job, counts),
      undoUntil: job.startedAt ? (until?.toISOString() ?? null) : null,
      hasRows: job.rowsPurgedAt === null && counts.total > 0,
    };
  }
}

const toRow = (r: ImportRow): ImportRowDto => ({
  id: r.id,
  rowNumber: r.rowNumber,
  status: r.status,
  values: r.raw as ImportCell[],
  errors: r.errors as unknown as ImportError[],
  targetId: r.targetId,
});

/** Textos propios de la importación y, si no hay, los de los formularios. */
function errorText(locale: Locale, code: string): string {
  for (const key of [`exchange.import.errors.${code}`, `validation.${code}`]) {
    try {
      const text = translate(locale, key);
      if (text !== key) return text;
    } catch {
      // Se prueba la siguiente.
    }
  }
  return translate(locale, 'validation.invalid');
}
