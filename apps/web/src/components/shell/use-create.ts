'use client';

import { useRouter } from 'next/navigation';
import { useCallback } from 'react';
import { useActivityUi } from '@/components/activities/ui-context';
import type { CreateAction } from '@/lib/navigation';

/** Ejecuta una acción de "Crear": abre su página o su diálogo. */
export function useCreate() {
  const router = useRouter();
  const ui = useActivityUi();
  return useCallback(
    ({ target }: CreateAction) => {
      if ('href' in target) router.push(target.href);
      else if (target.dialog === 'note') ui.note();
      else ui.create({ type: target.dialog, logged: target.dialog !== 'task' });
    },
    [router, ui],
  );
}
