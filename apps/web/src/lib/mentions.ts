'use client';

import type { CommentTarget, MentionCandidates } from '@crm/contracts';
import type { MentionOption } from '@crm/ui';
import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { api } from './client-api';

/**
 * E13: búsqueda para «@» en el editor. Avisa quién no ve el registro: esa persona no recibe aviso.
 * Sin registro (algo que todavía no se guardó) no se ofrecen menciones.
 */
export function useMentionSearch(
  target: CommentTarget,
  id: string | null | undefined,
): ((q: string) => Promise<MentionOption[]>) | undefined {
  const t = useTranslations('comments');
  const search = useCallback(
    async (q: string): Promise<MentionOption[]> => {
      if (!id) return [];
      const params = new URLSearchParams({ target, id, q: q.slice(0, 100) });
      const { items } = await api<MentionCandidates>(`mention-candidates?${params}`).catch(() => ({
        items: [],
      }));
      return items.map((m) => ({
        id: m.id,
        label: m.name,
        ...(m.canSee ? {} : { note: t('cannotSee') }),
      }));
    },
    [target, id, t],
  );
  return id ? search : undefined;
}
