import { z } from 'zod';

/**
 * DSL de filtros (docs/arquitectura.md §10): lo comparten listados, vistas guardadas y, más
 * adelante, reportes, exportaciones y automatizaciones. Las condiciones se combinan con Y.
 */
export const FILTER_OPS = {
  text: ['contains', 'eq', 'empty', 'not_empty'],
  select: ['eq', 'neq', 'empty', 'not_empty'],
  number: ['eq', 'gte', 'lte', 'empty', 'not_empty'],
  date: ['on_or_after', 'on_or_before', 'within_days', 'not_within_days', 'empty', 'not_empty'],
  boolean: ['eq'],
} as const;

export type FilterType = keyof typeof FILTER_OPS;
export type FilterOp = (typeof FILTER_OPS)[FilterType][number];
const OPS = [...new Set(Object.values(FILTER_OPS).flat())] as [FilterOp, ...FilterOp[]];

export const opNeedsValue = (op: string): boolean => op !== 'empty' && op !== 'not_empty';

/** Valor especial de campos de usuario: quien consulta. Mantiene vigentes las vistas guardadas. */
export const FILTER_ME = '$me';

export const FilterConditionSchema = z
  .object({
    /** Campo nativo o `cf:<clave>` para los personalizados. */
    field: z.string().min(1).max(80),
    op: z.enum(OPS),
    /** Varios valores equivalen a "alguno de". */
    value: z.union([z.string().max(300), z.array(z.string().max(300)).min(1).max(100)]).optional(),
  })
  .strict()
  .refine((c) => !opNeedsValue(c.op) || (c.value !== undefined && c.value !== ''), {
    message: 'Value required',
    path: ['value'],
  });

export const SortSchema = z
  .object({ field: z.string().min(1).max(40), dir: z.enum(['asc', 'desc']) })
  .strict();

export type FilterCondition = z.infer<typeof FilterConditionSchema>;
export type Sort = z.infer<typeof SortSchema>;
