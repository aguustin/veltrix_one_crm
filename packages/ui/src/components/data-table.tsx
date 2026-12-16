'use client';

import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type RowData,
  type RowSelectionState,
  type SortingState,
  type VisibilityState,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowDown, ArrowUp, Pencil } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { cn } from '../cn';
import { useUiLabels } from '../provider';
import { Button, IconButton } from './button';
import { ColumnPicker } from './column-picker';
import { Skeleton } from './display';
import { Checkbox } from './field';

declare module '@tanstack/react-table' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- firma exigida por la librería
  interface ColumnMeta<TData extends RowData, TValue> {
    /** Nombre de la columna: menú de columnas y etiqueta en la tarjeta móvil. */
    label?: string;
    align?: 'right';
    /** Columna de acciones: sin encabezado visible y fuera del menú de columnas. */
    actions?: boolean;
    /** Edición en la celda. `close` vuelve a mostrar el valor. */
    edit?: (row: TData, close: () => void) => ReactNode;
    canEdit?: (row: TData) => boolean;
  }
}

export interface TableSort {
  field: string;
  dir: 'asc' | 'desc';
}
/** Columnas visibles, en orden. Sin ancho se usa el de la definición. */
export interface TableColumn {
  id: string;
  width?: number;
}

const VIRTUAL_FROM = 80;
const WIDE = '(min-width: 768px)';

export interface DataTableProps<T> {
  /** Nombre accesible de la tabla. */
  caption: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- cada columna tiene su tipo de valor
  columns: ColumnDef<T, any>[];
  data: T[];
  getRowId: (row: T) => string;
  loading?: boolean;
  empty: ReactNode;
  onRowClick?: (row: T) => void;
  /** Activa la selección y muestra la barra de acciones masivas. */
  bulkActions?: (rows: T[], clear: () => void) => ReactNode;
  /** Muestra el menú para elegir columnas. */
  columnMenu?: boolean;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  /** Orden resuelto en el servidor. Sin esta propiedad la tabla ordena lo que tiene cargado. */
  sort?: TableSort[];
  onSortChange?: (sort: TableSort[]) => void;
  /** Columnas visibles, orden y ancho guardados por quien la usa. Activa el redimensionado. */
  view?: TableColumn[];
  onViewChange?: (view: TableColumn[]) => void;
  /** La tabla se desplaza dentro de la página, con encabezado fijo y filas virtualizadas. */
  fill?: boolean;
  /** J/K recorren las filas y Enter abre la enfocada. */
  keyboard?: boolean;
  /** Contenido a la izquierda del selector de columnas. */
  toolbar?: ReactNode;
}

/**
 * Tabla de datos: orden (con Mayús, por varias columnas), selección, columnas configurables,
 * densidad, edición en la celda y paginación por cursor. Por debajo de 768 px cada fila se muestra
 * como tarjeta.
 */
export function DataTable<T>({
  caption,
  columns,
  data,
  getRowId,
  loading = false,
  empty,
  onRowClick,
  bulkActions,
  columnMenu = false,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  sort,
  onSortChange,
  view,
  onViewChange,
  fill = false,
  keyboard = false,
  toolbar,
}: DataTableProps<T>) {
  const labels = useUiLabels();
  const [localSort, setLocalSort] = useState<SortingState>([]);
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const [localVisibility, setLocalVisibility] = useState<VisibilityState>({});
  const [editing, setEditing] = useState<{ row: string; column: string } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const wide = useMediaQuery(WIDE);

  const sorting = sort ? sort.map((s) => ({ id: s.field, desc: s.dir === 'desc' })) : localSort;
  const ids = useMemo(() => columns.map((c) => columnId(c)), [columns]);
  const columnVisibility = view
    ? Object.fromEntries(ids.map((id) => [id, view.some((v) => v.id === id)]))
    : localVisibility;

  const table = useReactTable({
    data,
    columns,
    getRowId,
    state: {
      sorting,
      rowSelection,
      columnVisibility,
      ...(view
        ? {
            columnOrder: view.map((v) => v.id),
            columnSizing: Object.fromEntries(
              view.flatMap((v) => (v.width ? [[v.id, v.width] as const] : [])),
            ),
          }
        : {}),
    },
    onSortingChange: (updater) => {
      const next = typeof updater === 'function' ? updater(sorting) : updater;
      if (sort) onSortChange?.(next.map((s) => ({ field: s.id, dir: s.desc ? 'desc' : 'asc' })));
      else setLocalSort(next);
    },
    manualSorting: Boolean(sort),
    onRowSelectionChange: setRowSelection,
    onColumnVisibilityChange: setLocalVisibility,
    onColumnSizingChange: (updater) => {
      if (!view) return;
      const current = Object.fromEntries(
        table.getVisibleLeafColumns().map((c) => [c.id, c.getSize()]),
      );
      const next = typeof updater === 'function' ? updater(current) : updater;
      onViewChange?.(
        view.map((v) => (next[v.id] ? { ...v, width: Math.round(next[v.id] as number) } : v)),
      );
    },
    columnResizeMode: 'onChange',
    enableColumnResizing: Boolean(view),
    defaultColumn: { minSize: 80, size: 160, maxSize: 900 },
    enableRowSelection: Boolean(bulkActions),
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const rows = table.getRowModel().rows;
  const selected = table.getSelectedRowModel().rows.map((r) => r.original);
  const virtual = fill && wide && rows.length > VIRTUAL_FROM;
  const virtualizer = useVirtualizer({
    count: virtual ? rows.length : 0,
    getScrollElement: () => scroller.current,
    estimateSize: () => 40,
    overscan: 12,
  });
  const items = virtual ? virtualizer.getVirtualItems() : null;
  const visibleRows = items ? items.map((i) => rows[i.index]!) : rows;
  const before = items?.[0]?.start ?? 0;
  const after = items ? virtualizer.getTotalSize() - (items.at(-1)?.end ?? 0) : 0;

  const move = (delta: number) => {
    const current = scroller.current?.querySelector<HTMLElement>('tr[data-row]:focus-within');
    const index = current ? Number(current.dataset.row) + delta : 0;
    if (index < 0 || index >= rows.length) return;
    if (virtual) virtualizer.scrollToIndex(index);
    requestAnimationFrame(() =>
      scroller.current?.querySelector<HTMLElement>(`tr[data-row="${index}"]`)?.focus(),
    );
  };
  const moveRef = useRef(move);
  moveRef.current = move;
  useEffect(() => {
    if (!keyboard) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if ((key !== 'j' && key !== 'k') || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement;
      if (target.isContentEditable || target.closest('input,textarea,select')) return;
      if (document.querySelector('[role=dialog],[role=alertdialog],[role=menu]')) return;
      e.preventDefault();
      moveRef.current(key === 'j' ? 1 : -1);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [keyboard]);

  const colCount = table.getVisibleLeafColumns().length + (bulkActions ? 1 : 0);
  const cellClass = 'border-line row-h border-b px-3 align-middle max-md:h-auto max-md:border-0';

  const fixed = Boolean(view);
  const width = table.getTotalSize() + (bulkActions ? 40 : 0);

  if (!loading && rows.length === 0) return <>{empty}</>;

  return (
    <div>
      {columnMenu || toolbar || selected.length > 0 ? (
        <div className="mb-2 flex min-h-8 flex-wrap items-center gap-2">
          {selected.length > 0 && bulkActions ? (
            <div
              role="toolbar"
              aria-label={labels.selected(selected.length)}
              className="flex flex-wrap items-center gap-2"
            >
              <span className="text-sm font-medium">{labels.selected(selected.length)}</span>
              {bulkActions(selected, () => setRowSelection({}))}
              <Button variant="tertiary" onClick={() => setRowSelection({})}>
                {labels.clear}
              </Button>
            </div>
          ) : (
            toolbar
          )}
          {columnMenu ? (
            <div className="ml-auto max-md:hidden">
              <ColumnPicker
                columns={columns
                  .filter((c) => !c.meta?.actions)
                  .map((c) => ({
                    id: columnId(c),
                    label: c.meta?.label ?? columnId(c),
                    locked: c.enableHiding === false,
                  }))}
                visible={
                  view ??
                  table
                    .getVisibleLeafColumns()
                    .filter((c) => !c.columnDef.meta?.actions)
                    .map((c) => ({ id: c.id }))
                }
                reorder={fixed}
                onChange={(next) =>
                  view
                    ? onViewChange?.(next)
                    : setLocalVisibility(
                        Object.fromEntries(
                          columns
                            .filter((c) => !c.meta?.actions)
                            .map((c) => [columnId(c), next.some((v) => v.id === columnId(c))]),
                        ),
                      )
                }
              />
            </div>
          ) : null}
        </div>
      ) : null}

      <div
        ref={scroller}
        className={cn(
          'border-line-strong overflow-x-auto rounded-md border',
          fill && 'md:max-h-[max(320px,calc(100dvh-240px))] md:overflow-auto',
        )}
      >
        {/* Los roles explícitos conservan la semántica al mostrar las filas como tarjetas. */}
        <table
          role="table"
          aria-busy={loading}
          aria-rowcount={virtual ? rows.length + 1 : undefined}
          style={fixed && wide ? { width, tableLayout: 'fixed', minWidth: '100%' } : undefined}
          className="w-full border-separate border-spacing-0 text-sm max-md:block"
        >
          <caption className="sr-only">{loading ? labels.loading : caption}</caption>
          {fixed && wide ? (
            <colgroup>
              {bulkActions ? <col style={{ width: 40 }} /> : null}
              {table.getVisibleLeafColumns().map((c) => (
                <col key={c.id} style={{ width: c.getSize() }} />
              ))}
            </colgroup>
          ) : null}
          <thead
            role="rowgroup"
            className={cn('bg-sunken max-md:sr-only', fill && 'sticky top-0 z-20')}
          >
            {table.getHeaderGroups().map((group) => (
              <tr key={group.id} role="row">
                {bulkActions ? (
                  <th
                    role="columnheader"
                    className={cn(cellClass, 'bg-sunken sticky left-0 z-10 w-10 pr-0')}
                  >
                    <Checkbox
                      aria-label={labels.selectAll}
                      checked={
                        table.getIsAllRowsSelected() ||
                        (table.getIsSomeRowsSelected() && 'indeterminate')
                      }
                      onCheckedChange={(v) => table.toggleAllRowsSelected(v === true)}
                    />
                  </th>
                ) : null}
                {group.headers.map((header, i) => {
                  const { meta } = header.column.columnDef;
                  const sort = header.column.getIsSorted();
                  const content = flexRender(header.column.columnDef.header, header.getContext());
                  return (
                    <th
                      key={header.id}
                      role="columnheader"
                      scope="col"
                      aria-sort={sort ? (sort === 'asc' ? 'ascending' : 'descending') : undefined}
                      className={cn(
                        cellClass,
                        'text-ink-2 text-left text-xs font-medium whitespace-nowrap',
                        meta?.align === 'right' && 'text-right',
                        'bg-sunken relative',
                        i === 0 && cn('sticky z-10', bulkActions ? 'left-10' : 'left-0'),
                      )}
                    >
                      {meta?.actions ? (
                        <span className="sr-only">{content}</span>
                      ) : header.column.getCanSort() ? (
                        <button
                          type="button"
                          onClick={header.column.getToggleSortingHandler()}
                          className="hover:text-ink inline-flex items-center gap-1"
                        >
                          {content}
                          {sort === 'asc' ? <ArrowUp size={12} aria-hidden /> : null}
                          {sort === 'desc' ? <ArrowDown size={12} aria-hidden /> : null}
                        </button>
                      ) : (
                        content
                      )}
                      {fixed && !meta?.actions ? (
                        <span
                          aria-hidden
                          onPointerDown={header.getResizeHandler()}
                          onDoubleClick={() =>
                            onViewChange?.(
                              (view ?? []).map((v) =>
                                v.id === header.column.id ? { id: v.id } : v,
                              ),
                            )
                          }
                          className={cn(
                            'hover:bg-line-control absolute inset-y-1.5 right-0 w-1 cursor-col-resize touch-none rounded-full select-none',
                            header.column.getIsResizing() && 'bg-accent',
                          )}
                        />
                      ) : null}
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody role="rowgroup" className="max-md:block">
            {before > 0 ? (
              <tr aria-hidden>
                <td colSpan={colCount} style={{ height: before, padding: 0 }} />
              </tr>
            ) : null}
            {loading
              ? Array.from({ length: 6 }, (_, i) => (
                  <tr key={i} role="row" className="max-md:block">
                    <td
                      role="cell"
                      colSpan={colCount}
                      className={cn(cellClass, 'max-md:block max-md:py-3')}
                    >
                      <Skeleton className={i % 2 ? 'w-2/3' : 'w-5/6'} />
                    </td>
                  </tr>
                ))
              : visibleRows.map((row) => (
                  <tr
                    key={row.id}
                    role="row"
                    ref={virtual ? virtualizer.measureElement : undefined}
                    data-index={row.index}
                    data-row={row.index}
                    tabIndex={keyboard ? -1 : undefined}
                    aria-rowindex={virtual ? row.index + 2 : undefined}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && e.target === e.currentTarget)
                        onRowClick?.(row.original);
                    }}
                    aria-selected={bulkActions ? row.getIsSelected() : undefined}
                    onClick={(e) => {
                      // Los controles dentro de la fila tienen su propia acción.
                      const control = (e.target as HTMLElement).closest(
                        'a,button,input,select,textarea,label,[data-editing]',
                      );
                      if (onRowClick && !control) onRowClick(row.original);
                    }}
                    className={cn(
                      'group focus-visible:-outline-offset-2 max-md:border-line max-md:relative max-md:block max-md:border-b max-md:p-3 [&:last-child>td]:border-b-0',
                      onRowClick && 'cursor-pointer',
                      row.getIsSelected() ? 'bg-accent-subtle' : 'hover:bg-muted',
                    )}
                  >
                    {bulkActions ? (
                      <td
                        role="cell"
                        className={cn(
                          cellClass,
                          rowBackground(row.getIsSelected()),
                          'w-10 pr-0 max-md:absolute max-md:right-1 max-md:bg-transparent md:sticky md:left-0 md:z-10',
                        )}
                      >
                        <Checkbox
                          aria-label={labels.selectRow}
                          checked={row.getIsSelected()}
                          onCheckedChange={(v) => row.toggleSelected(v === true)}
                        />
                      </td>
                    ) : null}
                    {row.getVisibleCells().map((cell, i) => {
                      const { meta } = cell.column.columnDef;
                      return (
                        <td
                          key={cell.id}
                          role="cell"
                          className={cn(
                            cellClass,
                            'max-md:flex max-md:items-center max-md:gap-2 max-md:px-0 max-md:py-0.5',
                            meta?.align === 'right' && 'text-right tabular-nums max-md:text-left',
                            meta?.actions &&
                              'w-12 text-right max-md:absolute max-md:top-2 max-md:right-2',
                            // En las tarjetas de pantallas chicas, los datos vacíos no ocupan lugar.
                            i > 0 && 'max-md:has-[[data-value]:empty]:hidden',
                            i === 0 && 'font-medium max-md:pr-10',
                            i === 0 &&
                              cn(
                                rowBackground(row.getIsSelected()),
                                'sticky z-10 max-md:static max-md:bg-transparent',
                                bulkActions ? 'left-10' : 'left-0',
                              ),
                            fixed && 'md:overflow-hidden md:text-ellipsis md:whitespace-nowrap',
                          )}
                        >
                          {i > 0 && meta?.label && !meta.actions ? (
                            <span className="text-ink-3 w-28 shrink-0 text-xs md:hidden">
                              {meta.label}
                            </span>
                          ) : null}
                          {editing?.row === row.id &&
                          editing.column === cell.column.id &&
                          meta?.edit ? (
                            <span data-editing className="block w-full">
                              {meta.edit(row.original, () => setEditing(null))}
                            </span>
                          ) : meta?.edit && (meta.canEdit?.(row.original) ?? true) ? (
                            <span className="group/cell flex min-w-0 items-center gap-1">
                              <span data-value className="min-w-0 flex-1 truncate">
                                {flexRender(cell.column.columnDef.cell, cell.getContext())}
                              </span>
                              <IconButton
                                icon={Pencil}
                                iconSize={12}
                                size="sm"
                                tooltip={false}
                                label={labels.editCell(meta.label ?? cell.column.id)}
                                onClick={() => setEditing({ row: row.id, column: cell.column.id })}
                                className="-my-1 size-6 opacity-0 group-hover/cell:opacity-100 focus-visible:opacity-100 max-md:hidden"
                              />
                            </span>
                          ) : (
                            <span data-value className="contents">
                              {flexRender(cell.column.columnDef.cell, cell.getContext())}
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
            {after > 0 ? (
              <tr aria-hidden>
                <td colSpan={colCount} style={{ height: after, padding: 0 }} />
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {hasMore && !loading ? (
        <div className="mt-3 flex justify-center">
          <Button loading={loadingMore} onClick={onLoadMore}>
            {labels.loadMore}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- cada columna tiene su tipo de valor
const columnId = (column: ColumnDef<any, any>): string =>
  column.id ?? String((column as { accessorKey?: string }).accessorKey);

/** Opaco: las columnas fijas tapan a las que se desplazan por debajo. */
const rowBackground = (selected: boolean) =>
  selected
    ? 'bg-[linear-gradient(var(--accent-subtle),var(--accent-subtle)),linear-gradient(var(--surface),var(--surface))]'
    : 'bg-surface group-hover:bg-muted';

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(true);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);
  return matches;
}
