'use client';

import { GROUP_LIMIT, type FilterItem, type GroupDto, type GroupsDto } from '@crm/contracts';
import { Banner, Button, Select, Skeleton, type FilterFieldDef } from '@crm/ui';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';

/** Selector "Agrupar por" de las tablas. */
export function GroupBySelect({
  fields,
  value,
  onChange,
}: {
  fields: { value: string; label: string }[];
  value: string | null;
  onChange: (value: string | null) => void;
}) {
  const t = useTranslations('groups');
  return (
    <Select
      aria-label={t('groupBy')}
      className="w-auto"
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value || null)}
    >
      <option value="">{t('none')}</option>
      {fields.map((f) => (
        <option key={f.value} value={f.value}>
          {t('by', { field: f.label })}
        </option>
      ))}
    </Select>
  );
}

/** Condición que deja sólo los registros de un grupo. */
export const groupFilter = (field: string, key: string | null): FilterItem =>
  key === null ? { field, op: 'empty' } : { field, op: 'eq', value: [key] };

/**
 * Tabla agrupada: un encabezado por grupo con su cantidad y totales; las filas de cada grupo se
 * piden al abrirlo, con el mismo listado y una condición más.
 */
export function GroupedTable({
  path,
  query,
  groupBy,
  field,
  label,
  totals,
  children,
}: {
  /** `leads`, `opportunities`, `customers` o `activities`. */
  path: string;
  /** Consulta del listado sin cursor, límite ni orden. */
  query: object;
  groupBy: string;
  /** Campo del filtro con el que se nombran los grupos. */
  field: FilterFieldDef | undefined;
  /** Nombre propio de un valor, cuando no está entre las opciones del filtro. */
  label?: (key: string) => string | undefined;
  totals?: (group: GroupDto) => ReactNode;
  children: (key: string | null) => ReactNode;
}) {
  const t = useTranslations('groups');
  const body = { ...query, groupBy };
  const groups = useQuery({
    queryKey: [path, 'groups', body],
    queryFn: () => api<GroupsDto>(`${path}/groups`, { method: 'POST', body }),
  });
  const [open, setOpen] = useState<Set<string>>(new Set());
  const name = (key: string | null) =>
    key === null
      ? t('empty')
      : (label?.(key) ??
        field?.options?.find((o) => o.value === key)?.label ??
        field?.format?.(key, 'eq') ??
        key);

  if (groups.error && !groups.data) {
    return <LoadError error={groups.error} retry={groups.refetch} />;
  }
  if (!groups.data) {
    return (
      <div className="flex flex-col gap-2">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-10" />
        ))}
      </div>
    );
  }
  if (groups.data.items.length === 0) {
    return <p className="text-ink-2 py-8 text-center text-sm">{t('noRecords')}</p>;
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
      {groups.data.capped ? (
        <Banner tone="warn">{t('capped', { count: GROUP_LIMIT })}</Banner>
      ) : null}
      {groups.data.items.map((g) => {
        const id = g.key ?? '';
        const expanded = open.has(id);
        const Icon = expanded ? ChevronDown : ChevronRight;
        return (
          <section key={id} className="border-line rounded-lg border">
            <Button
              variant="tertiary"
              className="w-full justify-start"
              aria-expanded={expanded}
              onClick={() =>
                setOpen((prev) => {
                  const next = new Set(prev);
                  if (expanded) next.delete(id);
                  else next.add(id);
                  return next;
                })
              }
            >
              <Icon size={16} strokeWidth={1.5} aria-hidden />
              <span className="font-medium">{g.label ?? name(g.key)}</span>
              <span className="text-ink-2 tabular-nums">{g.count}</span>
              {totals ? <span className="text-ink-2 ml-auto text-sm">{totals(g)}</span> : null}
            </Button>
            {expanded ? <div className="border-line border-t">{children(g.key)}</div> : null}
          </section>
        );
      })}
    </div>
  );
}
