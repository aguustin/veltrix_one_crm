'use client';

import type {
  ImportDto,
  ImportEntity,
  ImportField,
  ImportMapping,
  ImportPage,
  ImportTemplateDto,
  PermissionKey,
} from '@crm/contracts';
import { normalizeText } from '@crm/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useLocale } from 'next-intl';
import { api } from './client-api';

export const IMPORT_ENTITIES: ImportEntity[] = [
  'companies',
  'people',
  'leads',
  'opportunities',
  'activities',
];
export const IMPORT_PERMISSION: Record<ImportEntity, PermissionKey> = {
  companies: 'customers.import',
  people: 'customers.import',
  leads: 'leads.import',
  opportunities: 'opportunities.import',
  activities: 'activities.import',
};
export const IMPORT_LIST: Record<ImportEntity, string> = {
  companies: '/customers',
  people: '/customers',
  leads: '/leads',
  opportunities: '/opportunities',
  activities: '/activities',
};
export const WORKING = new Set<ImportDto['status']>([
  'analyzing',
  'validating',
  'running',
  'reverting',
]);

const useContentLocale = () => (useLocale() === 'en' ? 'en' : 'es');

export const importKey = (id: string) => ['imports', 'one', id] as const;

export const useImport = (id: string) =>
  useQuery({
    queryKey: importKey(id),
    queryFn: () => api<ImportDto>(`imports/${id}`),
    refetchInterval: (q) => (q.state.data && WORKING.has(q.state.data.status) ? 1_500 : false),
  });

export const useImports = () =>
  useInfiniteQuery({
    queryKey: ['imports', 'list'],
    queryFn: ({ pageParam }) =>
      api<ImportPage>(
        `imports?limit=50${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    refetchInterval: (q) =>
      q.state.data?.pages.some((p) => p.items.some((j) => WORKING.has(j.status))) ? 5_000 : false,
  });

export function useImportFields(entity: ImportEntity) {
  const locale = useContentLocale();
  return useQuery({
    queryKey: ['imports', 'fields', entity, locale],
    queryFn: () =>
      api<{ items: ImportField[] }>(`imports/fields?entity=${entity}&locale=${locale}`),
    select: (d) => d.items,
  });
}

export const useImportTemplates = (entity: ImportEntity) =>
  useQuery({
    queryKey: ['imports', 'templates', entity],
    queryFn: () => api<{ items: ImportTemplateDto[] }>(`imports/templates?entity=${entity}`),
    select: (d) => d.items,
  });

/** Vincula cada columna con el campo cuyo nombre o sinónimo coincide; cada campo, una sola vez. */
export function suggestFields(headers: string[], fields: ImportField[]): ImportMapping['fields'] {
  const out: ImportMapping['fields'] = {};
  const free = new Set(headers);
  const name = (h: string) =>
    normalizeText(h)
      .replace(/[_*:]+/g, ' ')
      .trim();
  // Primero el nombre del campo; después, los sinónimos.
  for (const exact of [true, false]) {
    for (const f of fields) {
      if (out[f.key]) continue;
      const aliases = exact ? [normalizeText(f.label)] : f.aliases;
      const header = [...free].find((h) => aliases.includes(name(h)));
      if (!header) continue;
      out[f.key] = { header };
      free.delete(header);
    }
  }
  return out;
}

/** Plantilla de ejemplo: los encabezados que se reconocen solos y una fila para completar. */
export function downloadSample(fields: ImportField[], filename: string, locale: string): void {
  const separator = locale === 'en' ? ',' : ';';
  const cell = (v: string) => (/[",;\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
  const shown = fields.filter((f) => f.key !== 'id');
  const lines = [shown.map((f) => cell(f.label)), shown.map((f) => cell(f.example))];
  const body = `\uFEFF${lines.map((l) => l.join(separator)).join('\r\n')}\r\n`;
  const url = URL.createObjectURL(new Blob([body], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
