'use client';

import { CircleAlert, CircleCheck, X } from 'lucide-react';
import { Toast } from 'radix-ui';
import { useSyncExternalStore } from 'react';
import { useUiLabels } from '../provider';
import { Button, IconButton } from './button';

export interface ToastOptions {
  title: string;
  description?: string;
  /** Los errores quedan hasta que se cierran. */
  tone?: 'success' | 'error';
  action?: { label: string; onClick: () => void };
}
interface ToastItem extends ToastOptions {
  id: number;
}

const MAX = 3;
const EMPTY: ToastItem[] = [];
let items: ToastItem[] = EMPTY;
let nextId = 1;
const listeners = new Set<() => void>();
const set = (next: ToastItem[]) => {
  items = next;
  listeners.forEach((l) => l());
};
const dismiss = (id: number) => set(items.filter((t) => t.id !== id));

/** Muestra un aviso. No se usa para errores de validación: esos van en el campo. */
export function toast(options: ToastOptions): void {
  set([...items, { ...options, id: nextId++ }].slice(-MAX));
}

export function Toaster() {
  const labels = useUiLabels();
  const list = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => items,
    () => EMPTY,
  );
  return (
    <Toast.Provider label={labels.notifications} swipeDirection="left">
      {list.map((t) => (
        <Toast.Root
          key={t.id}
          type={t.tone === 'error' ? 'foreground' : 'background'}
          duration={t.tone === 'error' ? Infinity : t.action ? 10_000 : 4000}
          onOpenChange={(open) => {
            if (!open) dismiss(t.id);
          }}
          className="border-line-strong bg-raised shadow-menu animate-pop flex items-start gap-2 rounded-md border p-3"
        >
          {t.tone === 'error' ? (
            <CircleAlert
              size={18}
              strokeWidth={1.5}
              className="text-danger mt-px shrink-0"
              aria-hidden
            />
          ) : (
            <CircleCheck
              size={18}
              strokeWidth={1.5}
              className="text-ok mt-px shrink-0"
              aria-hidden
            />
          )}
          <div className="min-w-0 flex-1">
            <Toast.Title className="text-sm font-medium">{t.title}</Toast.Title>
            {t.description ? (
              <Toast.Description className="text-ink-2 text-sm">{t.description}</Toast.Description>
            ) : null}
          </div>
          {t.action ? (
            <Toast.Action asChild altText={t.action.label}>
              <Button size="sm" onClick={t.action.onClick}>
                {t.action.label}
              </Button>
            </Toast.Action>
          ) : null}
          <Toast.Close asChild>
            <IconButton icon={X} label={labels.close} size="sm" tooltip={false} />
          </Toast.Close>
        </Toast.Root>
      ))}
      <Toast.Viewport className="fixed z-70 flex w-90 max-w-[calc(100vw-32px)] flex-col gap-2 outline-none max-md:inset-x-4 max-md:top-4 md:bottom-4 md:left-4" />
    </Toast.Provider>
  );
}
