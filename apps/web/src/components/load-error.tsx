'use client';

import { Button, EmptyState } from '@crm/ui';
import { CircleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useErrors } from '@/lib/use-errors';

/** Falla al cargar datos, con reintento. */
export function LoadError({ error, retry }: { error: unknown; retry: () => unknown }) {
  const t = useTranslations('errors');
  const { message } = useErrors();
  return (
    <div role="alert">
      <EmptyState
        icon={CircleAlert}
        title={t('title')}
        description={message(error)}
        actions={<Button onClick={() => void retry()}>{t('retry')}</Button>}
      />
    </div>
  );
}
