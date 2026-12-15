'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';
import type { AppModule } from '@/lib/navigation';

const SEQUENCE_MS = 1200;

/** Atajos globales (docs/ux-ui.md §5.1). No actúan al escribir ni con una capa abierta. */
export function useShortcuts({
  modules,
  openPalette,
  openHelp,
  openCreate,
}: {
  modules: AppModule[];
  openPalette: () => void;
  openHelp: () => void;
  openCreate: () => void;
}) {
  const router = useRouter();
  const goPressedAt = useRef(0);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openPalette();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      const target = e.target as HTMLElement;
      if (target.isContentEditable || target.closest('input,textarea,select')) return;
      if (document.querySelector('[role=dialog],[role=alertdialog],[role=menu]')) return;

      const key = e.key.toLowerCase();
      if (Date.now() - goPressedAt.current < SEQUENCE_MS) {
        goPressedAt.current = 0;
        const destination = modules.find((m) => m.key === key);
        if (destination) {
          e.preventDefault();
          router.push(destination.href);
        }
        return;
      }
      if (key === 'g') goPressedAt.current = Date.now();
      else if (key === '?') openHelp();
      else if (key === 'c') {
        e.preventDefault();
        openCreate();
      } else if (key === '/') {
        const search = document.querySelector<HTMLInputElement>('[data-local-search]');
        if (!search) return;
        e.preventDefault();
        search.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [modules, openPalette, openHelp, openCreate, router]);
}
