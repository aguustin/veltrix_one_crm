'use client';

import { Command } from 'cmdk';
import { Search, type LucideIcon } from 'lucide-react';
import { matchText } from '../match';
import { useUiLabels } from '../provider';
import { Kbd } from './menu';

export interface CommandEntry {
  id: string;
  label: string;
  /** Sinónimos para la búsqueda. */
  keywords?: string[];
  icon?: LucideIcon;
  shortcut?: string;
  run: () => void;
}
export interface CommandGroup {
  label: string;
  items: CommandEntry[];
}

/** Paleta de comandos (Ctrl/⌘ K): navegación y acciones; desde E2, también registros. */
export function CommandPalette({
  open,
  onOpenChange,
  label,
  placeholder,
  groups,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  label: string;
  placeholder: string;
  groups: CommandGroup[];
}) {
  const labels = useUiLabels();
  return (
    <Command.Dialog
      open={open}
      onOpenChange={onOpenChange}
      label={label}
      loop
      filter={matchText}
      overlayClassName="bg-overlay animate-fade fixed inset-0 z-50"
      contentClassName="border-line-strong bg-raised shadow-modal animate-pop fixed inset-x-0 top-[12vh] z-50 mx-auto w-[calc(100vw-32px)] max-w-150 overflow-hidden rounded-lg border"
    >
      <div className="border-line-strong flex items-center gap-2 border-b px-4">
        <Search size={18} strokeWidth={1.5} aria-hidden className="text-ink-3 shrink-0" />
        <Command.Input
          placeholder={placeholder}
          className="h-12 w-full bg-transparent text-base outline-none"
        />
      </div>
      <Command.List className="max-h-[50vh] overflow-auto p-2">
        <Command.Empty className="text-ink-3 p-4 text-center text-sm">
          {labels.noResults}
        </Command.Empty>
        {groups
          .filter((g) => g.items.length > 0)
          .map((group) => (
            <Command.Group
              key={group.label}
              heading={group.label}
              className="[&_[cmdk-group-heading]]:text-ink-3 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium"
            >
              {group.items.map(({ id, label: text, keywords, icon: Icon, shortcut, run }) => (
                <Command.Item
                  key={id}
                  value={`${text} ${id}`}
                  keywords={keywords}
                  onSelect={() => {
                    onOpenChange(false);
                    run();
                  }}
                  className="data-[selected=true]:bg-raised-hover flex min-h-9 items-center gap-2.5 rounded-sm px-2 text-sm"
                >
                  {Icon ? (
                    <Icon size={16} strokeWidth={1.5} aria-hidden className="text-ink-3" />
                  ) : null}
                  <span className="flex-1">{text}</span>
                  {shortcut ? <Kbd>{shortcut}</Kbd> : null}
                </Command.Item>
              ))}
            </Command.Group>
          ))}
      </Command.List>
    </Command.Dialog>
  );
}
