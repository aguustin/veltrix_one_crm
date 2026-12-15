'use client';

import { useLocale } from 'next-intl';
import { useCallback } from 'react';

/** Texto de un valor traducible de la organización. El español es obligatorio y sirve de respaldo. */
export function useLabel() {
  const locale = useLocale();
  return useCallback(
    (label: { es: string; en?: string }) => (locale === 'en' && label.en) || label.es,
    [locale],
  );
}
