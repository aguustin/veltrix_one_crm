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
import { ArrowDown, ArrowUp, SlidersHorizontal } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { cn } from '../cn';
import { useUiLabels } from '../provider';
import { Button } from './button';
import { Skeleton } from './display';
import { Checkbox } from './field';
import { Menu, MenuCheckItem } from './menu';

declare module '@tanstack/react-table' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- firma exigida por la librería
  interface ColumnMeta<TData extends RowData, TValue> {
    /** Nombre de la columna: menú de columnas y etiqueta en la tarjeta móvil. */
    label?: string;
    align?: 'right';
    /** Columna de acciones: sin encabezado visible y fuera del menú de columnas. */
    actions?: boolean;
  }
}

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
}

/**
 * Tabla de datos: orden (con Mayús, por varias columnas), selección, columnas configurables,
 * densidad y paginación por cursor. Por debajo de 768 px cada fila se muestra como tarjeta.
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
}: DataTableProps<T>) {
  const labels = useUiLabels();
  const [sorting, setSorting] = useState<SortingState>([]);
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>({});
  const table = useReactTable({
    data,
    columns,
    getRowId,
    state: { sorting, rowSelection, columnVisibility },
    onSortingChange: setSorting,
    onRowSelectionChange: setRowSelection,
    onColumnVisibilityChange: setColumnVisibility,
    enableRowSelection: Boolean(bulkActions),
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const rows = table.getRowModel().rows;
  const selected = table.getSelectedRowModel().rows.map((r) => r.original);
  const colCount = table.getVisibleLeafColumns().length + (bulkActions ? 1 : 0);
  const cellClass = 'border-line row-h border-b px-3 align-middle max-md:h-auto max-md:border-0';

  if (!loading && rows.length === 0) return <>{empty}</>;

  return (
    <div>
      {columnMenu || selected.length > 0 ? (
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
          ) : null}
          {columnMenu ? (
            <div className="ml-auto max-md:hidden">
              <Menu
                trigger={
                  <Button variant="tertiary" icon={SlidersHorizontal}>
                    {labels.columns}
                  </Button>
                }
              >
                {table
                  .getAllLeafColumns()
                  .filter((c) => !c.columnDef.meta?.actions)
                  .map((c) => (
                    <MenuCheckItem
                      key={c.id}
                      checked={c.getIsVisible()}
                      disabled={!c.getCanHide()}
                      onChange={(v) => c.toggleVisibility(v)}
                    >
                      {c.columnDef.meta?.label ?? c.id}
                    </MenuCheckItem>
                  ))}
              </Menu>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="border-line-strong overflow-x-auto rounded-md border">
        {/* Los roles explícitos conservan la semántica al mostrar las filas como tarjetas. */}
        <table
          role="table"
          aria-busy={loading}
          className="w-full border-collapse text-sm max-md:block"
        >
          <caption className="sr-only">{loading ? labels.loading : caption}</caption>
          <thead role="rowgroup" className="bg-sunken max-md:sr-only">
            {table.getHeaderGroups().map((group) => (
              <tr key={group.id} role="row">
                {bulkActions ? (
                  <th role="columnheader" className={cn(cellClass, 'w-10 pr-0')}>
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
                        i === 0 && !bulkActions && 'bg-sunken sticky left-0',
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
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody role="rowgroup" className="max-md:block">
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
              : rows.map((row) => (
                  <tr
                    key={row.id}
                    role="row"
                    aria-selected={bulkActions ? row.getIsSelected() : undefined}
                    onClick={(e) => {
                      // Los controles dentro de la fila tienen su propia acción.
                      const control = (e.target as HTMLElement).closest('a,button,input,select');
                      if (onRowClick && !control) onRowClick(row.original);
                    }}
                    className={cn(
                      'group max-md:border-line max-md:relative max-md:block max-md:border-b max-md:p-3 [&:last-child>td]:border-b-0',
                      onRowClick && 'cursor-pointer',
                      row.getIsSelected() ? 'bg-accent-subtle' : 'hover:bg-muted',
                    )}
                  >
                    {bulkActions ? (
                      <td
                        role="cell"
                        className={cn(cellClass, 'w-10 pr-0 max-md:absolute max-md:right-1')}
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
                            i === 0 && 'font-medium max-md:pr-10',
                            i === 0 &&
                              !bulkActions &&
                              'bg-surface group-hover:bg-muted sticky left-0 max-md:static max-md:bg-transparent',
                          )}
                        >
                          {i > 0 && meta?.label && !meta.actions ? (
                            <span className="text-ink-3 w-28 shrink-0 text-xs md:hidden">
                              {meta.label}
                            </span>
                          ) : null}
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      );
                    })}
                  </tr>
                ))}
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
