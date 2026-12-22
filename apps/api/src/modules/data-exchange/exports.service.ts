import { Inject, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  EXPORT_IMMEDIATE_LIMIT,
  EXPORT_MAX_ROWS,
  EXPORT_TTL_HOURS,
  PARTY_FIELD_ENTITIES,
  type CreateExport,
  type ExportColumn,
  type ExportEntity,
  type ExportJobDto,
  type FieldEntity,
  type MemberRef,
  type PermissionKey,
} from '@crm/contracts';
import type { ExportJob, Prisma } from '@crm/db';
import { translate } from '@crm/i18n';
import { localDate, newId, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { requestContext } from '../../core/context/request-context';
import { TenantDb } from '../../core/db/tenant-db';
import { SecurityEvents } from '../../core/security/security-events';
import { AppError } from '../../core/errors/app-error';
import { jobId, QueueName } from '../../core/queue/queues';
import { QueueService } from '../../core/queue/queue.service';
import { AccessService, type AccessContext } from '../access/access.service';
import { AgendaService } from '../activities/agenda.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditService } from '../audit/audit.service';
import { CatalogService } from '../catalog/catalog.service';
import { OBJECT_STORAGE, type ObjectStorage } from '../collaboration/storage';
import { CustomersService } from '../customers/customers.service';
import { LookupsService } from '../customization/lookups.service';
import { LeadsService } from '../leads/leads.service';
import { ProposalsService } from '../proposals/proposals.service';
import { OpportunitiesService } from '../sales/opportunities.service';
import {
  customFieldColumns,
  EXPORT_COLUMNS,
  headerOf,
  type CellValue,
  type ExportColumnSpec,
  type ValueContext,
} from './export-columns';
import { writeSheet } from './sheet';

export const EXPORT_JOB = 'exchange.export';
export interface ExportJobData {
  organizationId: string;
  memberId: string;
  exportId: string;
}

const PAGE = 200;
const MIME = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
} as const;

/** Permiso para exportar cada entidad y, si es por alcance, el de ver que acota. */
const PERMISSION: Record<ExportEntity, { needs: PermissionKey; narrows?: PermissionKey }> = {
  customers: { needs: 'customers.export', narrows: 'customers.view' },
  leads: { needs: 'leads.export', narrows: 'leads.view' },
  opportunities: { needs: 'opportunities.export', narrows: 'opportunities.view' },
  proposals: { needs: 'proposals.export', narrows: 'proposals.view' },
  activities: { needs: 'activities.export', narrows: 'activities.view' },
  products: { needs: 'catalog.export' },
  audit: { needs: 'audit.view' },
};

interface Page {
  items: unknown[];
  nextCursor: string | null;
  members?: Record<string, MemberRef>;
}
interface Collected {
  headers: string[];
  keys: string[];
  rows: CellValue[][];
}

/**
 * Exportación de listados (D14). Recorre la misma consulta que usa cada listado, con el permiso de
 * ver acotado al de exportar: nunca sale más de lo que el usuario ve en pantalla.
 */
/** Entidades exportables con campos personalizados. */
const CUSTOM_KINDS: Partial<Record<ExportEntity, readonly FieldEntity[]>> = {
  customers: PARTY_FIELD_ENTITIES,
  leads: ['lead'],
  opportunities: ['opportunity'],
};

@Injectable()
export class ExportsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly lookups: LookupsService,
    private readonly customers: CustomersService,
    private readonly leads: LeadsService,
    private readonly opportunities: OpportunitiesService,
    private readonly proposals: ProposalsService,
    private readonly agenda: AgendaService,
    private readonly catalog: CatalogService,
    private readonly auditLog: AuditLogService,
    private readonly audit: AuditService,
    private readonly security: SecurityEvents,
    private readonly queues: QueueService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Columnas que quien consulta puede exportar. */
  async columns(entity: ExportEntity, locale: 'es' | 'en'): Promise<{ items: ExportColumn[] }> {
    this.assertAllowed(this.access.current(), entity);
    const specs = await this.specs(entity, locale);
    return { items: specs.map((s) => ({ key: s.key, label: headerOf(s, locale) })) };
  }

  async create(input: CreateExport): Promise<ExportJobDto> {
    const ctx = this.access.current();
    this.assertAllowed(ctx, input.entity);
    const organizationId = requestContext.require().organizationId as string;
    const data = await this.collect(input, EXPORT_IMMEDIATE_LIMIT + 1);
    const large = data.rows.length > EXPORT_IMMEDIATE_LIMIT;
    if (large && !this.access.has(ctx, 'exports.large')) {
      throw new AppError(ErrorCode.forbidden, undefined, [{ path: 'rows', code: 'too_large' }]);
    }
    const job = await this.tenantDb.run((tx) =>
      tx.exportJob.create({
        data: {
          id: newId(),
          organizationId,
          requestedById: ctx.memberId,
          entityType: input.entity,
          query: input.query as Prisma.InputJsonObject,
          columns: input.columns,
          format: input.format,
          locale: input.locale,
          status: large ? 'queued' : 'running',
          large,
          createdAt: this.clock.now(),
        },
      }),
    );
    if (!large) return this.dto(await this.finish(job, data));
    const payload: ExportJobData = {
      organizationId,
      memberId: ctx.memberId,
      exportId: job.id,
    };
    await this.queues
      .get(QueueName.exchange)
      .add(EXPORT_JOB, payload, { jobId: jobId('export', job.id), attempts: 1 });
    return this.dto(job);
  }

  /** Últimas exportaciones de quien consulta. */
  async mine(): Promise<{ items: ExportJobDto[] }> {
    const { memberId } = this.access.current();
    const rows = await this.tenantDb.run((tx) =>
      tx.exportJob.findMany({
        where: { requestedById: memberId },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
    );
    return { items: await Promise.all(rows.map((r) => this.dto(r))) };
  }

  /** Sólo la puede ver y descargar quien la pidió. */
  async get(id: string): Promise<ExportJobDto> {
    const { memberId } = this.access.current();
    const row = await this.tenantDb.run((tx) =>
      tx.exportJob.findFirst({ where: { id, requestedById: memberId } }),
    );
    if (!row) throw new AppError(ErrorCode.notFound);
    return this.dto(row);
  }

  /** Worker: corre con los permisos vigentes de quien la pidió, no con los del momento del pedido. */
  async generate(id: string): Promise<{ rows: number | null }> {
    const ctx = this.access.current();
    const job = await this.tenantDb.run((tx) =>
      tx.exportJob.findFirst({ where: { id, requestedById: ctx.memberId, status: 'queued' } }),
    );
    if (!job) return { rows: null };
    await this.tenantDb.run((tx) =>
      tx.exportJob.update({ where: { id }, data: { status: 'running' } }),
    );
    try {
      const input = {
        entity: job.entityType,
        query: job.query,
        columns: job.columns,
        format: job.format,
        locale: job.locale,
      } as unknown as CreateExport;
      this.assertAllowed(ctx, input.entity);
      if (!this.access.has(ctx, 'exports.large')) throw new AppError(ErrorCode.forbidden);
      const data = await this.collect(input, EXPORT_MAX_ROWS + 1);
      if (data.rows.length > EXPORT_MAX_ROWS) {
        await this.fail(id, 'too_many_rows');
        return { rows: null };
      }
      await this.finish(job, data);
      return { rows: data.rows.length };
    } catch (error) {
      const forbidden = error instanceof AppError && error.code === ErrorCode.forbidden;
      await this.fail(id, forbidden ? 'forbidden' : 'failed');
      throw error;
    }
  }

  // ── Interno ──────────────────────────────────────────────────
  private assertAllowed(ctx: AccessContext, entity: ExportEntity): void {
    if (!this.access.has(ctx, PERMISSION[entity].needs)) throw new AppError(ErrorCode.forbidden);
  }

  private fail(id: string, error: string) {
    return this.tenantDb.run((tx) =>
      tx.exportJob.update({
        where: { id },
        data: { status: 'failed', error, finishedAt: this.clock.now() },
      }),
    );
  }

  private async specs(
    entity: ExportEntity,
    locale: 'es' | 'en',
    wanted: string[] = [],
  ): Promise<ExportColumnSpec<unknown>[]> {
    const all = [...EXPORT_COLUMNS[entity]] as ExportColumnSpec<unknown>[];
    const kinds = CUSTOM_KINDS[entity];
    if (kinds) {
      const { customFields } = await this.lookups.lookups();
      type Row = { customFields: Record<string, unknown>; kind?: FieldEntity };
      const kindOf = (r: Row): FieldEntity => r.kind ?? (kinds[0] as FieldEntity);
      all.push(
        ...(customFieldColumns<Row>(
          customFields,
          locale,
          kindOf,
          kinds,
        ) as ExportColumnSpec<unknown>[]),
      );
    }
    if (wanted.length === 0) return all;
    const chosen = wanted.flatMap((k) => all.find((c) => c.key === k) ?? []);
    return chosen.length > 0 ? chosen : all;
  }

  /** Hasta `max` filas. Cada página es una consulta propia: no va dentro de una transacción. */
  private async collect(input: CreateExport, max: number): Promise<Collected> {
    const { needs, narrows } = PERMISSION[input.entity];
    const scope = this.access.current().permissions[needs].scope;
    const specs = await this.specs(input.entity, input.locale, input.columns);
    const { timezone } = await this.tenantDb.run((tx) =>
      tx.orgSettings.findFirstOrThrow({ select: { timezone: true } }),
    );
    const context: ValueContext = {
      locale: input.locale,
      timezone,
      lookups: await this.lookups.lookups(),
      members: {},
    };
    const rows: CellValue[][] = [];
    await this.access.narrowed(narrows ? { [narrows]: scope } : {}, async () => {
      let cursor: string | undefined;
      do {
        const page = await this.page(input, cursor);
        Object.assign(context.members, page.members);
        for (const item of page.items) {
          if (rows.length >= max) return;
          rows.push(specs.map((s) => s.value(item, context)));
        }
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
    });
    return {
      headers: specs.map((s) => headerOf(s, input.locale)),
      keys: specs.map((s) => s.key),
      rows,
    };
  }

  private async page(input: CreateExport, cursor: string | undefined): Promise<Page> {
    const paging = { cursor, limit: PAGE };
    switch (input.entity) {
      case 'customers': {
        const page = await this.customers.query({ ...input.query, ...paging });
        return { ...page, members: page.refs.members };
      }
      case 'leads':
        return this.leads.query({ ...input.query, ...paging });
      case 'opportunities':
        return this.opportunities.query({ ...input.query, ...paging });
      case 'proposals':
        return this.proposals.query({ ...input.query, ...paging });
      case 'activities':
        return this.agenda.query({ ...input.query, ...paging });
      case 'products':
        return this.catalog.query({ ...input.query, ...paging });
      case 'audit':
        return this.auditLog.query({ ...input.query, ...paging });
    }
  }

  private async finish(job: ExportJob, data: Collected): Promise<ExportJob> {
    const format = job.format as 'csv' | 'xlsx';
    const locale = job.locale as 'es' | 'en';
    const name = translate(locale, `exchange.entities.${job.entityType}`);
    const body = await writeSheet(format, data.headers, data.rows, name);
    const now = this.clock.now();
    const filename = `${name} ${localDate(now, 'UTC')}.${format}`;
    const storageKey = `${job.organizationId}/exports/${job.id}.${format}`;
    await this.storage.put(storageKey, body, { filename, mimeType: MIME[format] });
    const context = {
      entity: job.entityType,
      rows: data.rows.length,
      columns: data.keys,
      format,
      query: job.query as Prisma.InputJsonValue,
    };
    const done = await this.tenantDb.run(async (tx) => {
      await this.audit.record(tx, {
        category: 'data_exchange',
        action: 'export.created',
        entityType: 'export',
        entityId: job.id,
        context,
      });
      if (job.large) {
        await this.audit.record(tx, {
          category: 'security',
          action: 'export.large',
          entityType: 'export',
          entityId: job.id,
          context: { entity: job.entityType, rows: data.rows.length },
        });
      }
      return tx.exportJob.update({
        where: { id: job.id },
        data: {
          status: 'ready',
          rowCount: data.rows.length,
          storageKey,
          filename,
          sizeBytes: body.length,
          finishedAt: now,
          expiresAt: new Date(now.getTime() + EXPORT_TTL_HOURS * 3_600_000),
        },
      });
    });
    if (job.large) {
      await this.security.report('crm.export_large', {
        entity: job.entityType,
        rows: data.rows.length,
      });
    }
    return done;
  }

  private async dto(r: ExportJob): Promise<ExportJobDto> {
    const live = r.status === 'ready' && r.expiresAt !== null && r.expiresAt > this.clock.now();
    return {
      id: r.id,
      entity: r.entityType as ExportEntity,
      format: r.format as 'csv' | 'xlsx',
      status: r.status === 'ready' && !live ? 'expired' : r.status,
      large: r.large,
      rowCount: r.rowCount,
      filename: r.filename,
      error: r.error,
      expiresAt: r.expiresAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
      finishedAt: r.finishedAt?.toISOString() ?? null,
      downloadUrl:
        live && r.storageKey
          ? await this.storage.presignDownload(r.storageKey, {
              filename: r.filename ?? `${r.id}.${r.format}`,
              mimeType: MIME[r.format as 'csv' | 'xlsx'],
            })
          : null,
    };
  }
}
