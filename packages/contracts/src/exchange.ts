import { z } from 'zod';
import { ActivityQuerySchema } from './activities';
import { AuditFiltersSchema } from './audit';
import { ProductQuerySchema } from './catalog';
import { CustomerQuerySchema } from './customers';
import { LeadQuerySchema } from './leads';
import { OpportunityQuerySchema } from './opportunities';
import { ProposalQuerySchema } from './proposals';

const Id = z.string().uuid();

/** D14: sin `exports.large`, hasta este número de filas; se genera al momento. */
export const EXPORT_IMMEDIATE_LIMIT = 5_000;
/** Tope absoluto, también con `exports.large` (en segundo plano). */
export const EXPORT_MAX_ROWS = 100_000;
/** El archivo de una exportación se puede descargar durante este plazo. */
export const EXPORT_TTL_HOURS = 24;

export const ExportEntity = z.enum([
  'customers',
  'leads',
  'opportunities',
  'proposals',
  'activities',
  'products',
  'audit',
]);
export type ExportEntity = z.infer<typeof ExportEntity>;
export const ExportFormat = z.enum(['csv', 'xlsx']);
export const ExportStatus = z.enum(['queued', 'running', 'ready', 'failed', 'expired']);

const page = { cursor: true, limit: true } as const;
const common = {
  /** Claves de columna en orden; vacío: todas las permitidas. */
  columns: z.array(z.string().max(100)).max(200).default([]),
  format: ExportFormat.default('xlsx'),
  /** Idioma de los encabezados y valores. */
  locale: z.enum(['es', 'en']).default('es'),
};

/** Exportar un listado con sus filtros actuales (docs/ux-ui.md §7.19). */
export const CreateExportSchema = z.discriminatedUnion('entity', [
  z.object({ entity: z.literal('customers'), query: CustomerQuerySchema.omit(page), ...common }),
  z.object({ entity: z.literal('leads'), query: LeadQuerySchema.omit(page), ...common }),
  z.object({
    entity: z.literal('opportunities'),
    query: OpportunityQuerySchema.omit(page),
    ...common,
  }),
  z.object({ entity: z.literal('proposals'), query: ProposalQuerySchema.omit(page), ...common }),
  z.object({ entity: z.literal('activities'), query: ActivityQuerySchema.omit(page), ...common }),
  z.object({ entity: z.literal('products'), query: ProductQuerySchema.omit(page), ...common }),
  z.object({ entity: z.literal('audit'), query: AuditFiltersSchema, ...common }),
]);

export const ExportColumnSchema = z.object({ key: z.string(), label: z.string() });

export const ExportJobSchema = z.object({
  id: Id,
  entity: ExportEntity,
  format: ExportFormat,
  status: ExportStatus,
  large: z.boolean(),
  rowCount: z.number().int().nullable(),
  filename: z.string().nullable(),
  /** `too_large`: supera el límite sin `exports.large`; `too_many_rows`: supera el tope. */
  error: z.string().nullable(),
  expiresAt: z.string().nullable(),
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
  /** Sólo cuando está lista y vigente. */
  downloadUrl: z.string().nullable(),
});

export type CreateExport = z.infer<typeof CreateExportSchema>;
export type ExportFormat = z.infer<typeof ExportFormat>;
export type ExportStatus = z.infer<typeof ExportStatus>;
export type ExportColumn = z.infer<typeof ExportColumnSchema>;
export type ExportJobDto = z.infer<typeof ExportJobSchema>;
