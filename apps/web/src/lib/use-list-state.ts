'use client';

import {
  FilterItemSchema,
  SavedViewConfigSchema,
  SortSchema,
  type FilterItem,
  type SavedViewConfig,
  type Sort,
} from '@crm/contracts';
import type { TableColumn } from '@crm/ui';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { z } from 'zod';

export interface ListOptions<Tab extends string> {
  path: string;
  /** La primera es la predeterminada. */
  tabs: readonly [Tab, ...Tab[]];
  columns: TableColumn[];
  /** Dónde se guardan las columnas elegidas en este navegador. */
  columnsKey: string;
  /** Formas de verse (parámetro `mode`); la primera es la predeterminada. */
  layouts?: readonly [Layout, ...Layout[]];
}

type Layout = NonNullable<SavedViewConfig['layout']>;

const parse = <S extends z.ZodTypeAny>(schema: S, text: string | null): z.output<S> | null => {
  if (!text) return null;
  try {
    const result = schema.safeParse(JSON.parse(text));
    return result.success ? (result.data as z.output<S>) : null;
  } catch {
    return null;
  }
};

/**
 * Estado del listado en la URL: se comparte, se recarga y se vuelve a él sin perder nada. Las
 * opciones deben ser constantes del módulo.
 */
export function useListState<Tab extends string>({
  path,
  tabs,
  columns: defaultColumns,
  columnsKey,
  layouts,
}: ListOptions<Tab>) {
  const params = useSearchParams();
  const raw = params.toString();
  const state = useMemo(() => {
    const query = new URLSearchParams(raw);
    const tab = query.get('tab');
    return {
      tab: tabs.find((x) => x === tab) ?? tabs[0],
      q: query.get('q') ?? '',
      filters: parse(z.array(FilterItemSchema).max(30), query.get('filters')) ?? [],
      sort: parse(z.array(SortSchema).max(3), query.get('sort')) ?? [],
      view: query.get('view'),
      groupBy: query.get('group'),
      layout: layouts?.find((x) => x === query.get('mode')) ?? layouts?.[0] ?? null,
      open: query.get('open'),
      creating: query.get('new'),
    };
  }, [raw, tabs, layouts]);

  /** Cambia la URL sin volver a pedir la página al servidor. */
  const set = useCallback(
    (patch: Record<string, string | null>) => {
      const query = new URLSearchParams(window.location.search);
      for (const [key, value] of Object.entries(patch)) {
        if (value) query.set(key, value);
        else query.delete(key);
      }
      const text = query.toString();
      window.history.replaceState(null, '', text ? `${path}?${text}` : path);
    },
    [path],
  );

  const [columns, setLocalColumns] = useState<TableColumn[]>(defaultColumns);
  useEffect(() => {
    const saved = parse(
      SavedViewConfigSchema.shape.columns,
      window.localStorage.getItem(columnsKey),
    );
    if (saved?.length) setLocalColumns(saved);
  }, [columnsKey]);
  const setColumns = useCallback(
    (next: TableColumn[]) => {
      setLocalColumns(next);
      window.localStorage.setItem(columnsKey, JSON.stringify(next));
    },
    [columnsKey],
  );

  const setFilters = useCallback(
    (filters: FilterItem[]) =>
      set({ filters: filters.length > 0 ? JSON.stringify(filters) : null }),
    [set],
  );
  const setSort = useCallback(
    (sort: Sort[]) => set({ sort: sort.length > 0 ? JSON.stringify(sort.slice(0, 3)) : null }),
    [set],
  );

  const config: SavedViewConfig = useMemo(
    () => ({
      tab: state.tab,
      ...(state.q ? { q: state.q } : {}),
      filters: state.filters,
      sort: state.sort,
      columns,
      ...(state.groupBy ? { groupBy: state.groupBy } : {}),
      ...(state.layout ? { layout: state.layout } : {}),
    }),
    [state, columns],
  );
  const applyView = useCallback(
    (id: string | null, view: SavedViewConfig | null) => {
      set({
        view: id,
        tab: view?.tab && view.tab !== tabs[0] ? view.tab : null,
        q: view?.q ?? null,
        filters: view?.filters.length ? JSON.stringify(view.filters) : null,
        sort: view?.sort.length ? JSON.stringify(view.sort) : null,
        group: view?.groupBy ?? null,
        ...(layouts
          ? { mode: view?.layout && view.layout !== layouts[0] ? view.layout : null }
          : {}),
      });
      setColumns(view?.columns?.length ? view.columns : defaultColumns);
    },
    [set, setColumns, tabs, defaultColumns, layouts],
  );

  return { ...state, columns, config, set, setFilters, setSort, setColumns, applyView };
}
