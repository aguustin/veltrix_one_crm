'use client';

import { ArrowDown, ArrowUp, SlidersHorizontal } from 'lucide-react';
import { Popover } from 'radix-ui';
import { useUiLabels } from '../provider';
import { Button, IconButton } from './button';
import type { TableColumn } from './data-table';
import { Checkbox } from './field';

/** Elige qué columnas se ven y, si la tabla lo admite, en qué orden. */
export function ColumnPicker({
  columns,
  visible,
  reorder,
  onChange,
}: {
  columns: { id: string; label: string; locked: boolean }[];
  visible: TableColumn[];
  reorder: boolean;
  onChange: (visible: TableColumn[]) => void;
}) {
  const labels = useUiLabels();
  const shown = visible.flatMap((v) => columns.filter((c) => c.id === v.id));
  const hidden = columns.filter((c) => !visible.some((v) => v.id === c.id));
  const ordered = reorder ? [...shown, ...hidden] : columns;
  const move = (index: number, delta: number) => {
    const next = [...visible];
    next.splice(index + delta, 0, ...next.splice(index, 1));
    onChange(next);
  };
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <Button variant="tertiary" icon={SlidersHorizontal}>
          {labels.columns}
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={4}
          collisionPadding={8}
          className="border-line-strong bg-raised shadow-menu animate-pop z-30 max-h-(--radix-popover-content-available-height) w-72 overflow-auto rounded-md border p-2"
        >
          <ul>
            {ordered.map((c) => {
              const index = visible.findIndex((v) => v.id === c.id);
              return (
                <li key={c.id} className="flex h-8 items-center gap-1 pl-1">
                  <label className="flex min-w-0 flex-1 items-center gap-2 text-sm">
                    <Checkbox
                      checked={index >= 0}
                      disabled={c.locked}
                      onCheckedChange={(v) =>
                        onChange(
                          v === true
                            ? [...visible, { id: c.id }]
                            : visible.filter((x) => x.id !== c.id),
                        )
                      }
                    />
                    <span className="truncate">{c.label}</span>
                  </label>
                  {/* La primera columna identifica la fila: queda fija en su lugar. */}
                  {reorder && index > 0 ? (
                    <>
                      <IconButton
                        icon={ArrowUp}
                        size="sm"
                        tooltip={false}
                        label={labels.moveUp(c.label)}
                        disabled={index === 1}
                        onClick={() => move(index, -1)}
                      />
                      <IconButton
                        icon={ArrowDown}
                        size="sm"
                        tooltip={false}
                        label={labels.moveDown(c.label)}
                        disabled={index === visible.length - 1}
                        onClick={() => move(index, 1)}
                      />
                    </>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
