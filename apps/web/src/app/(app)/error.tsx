'use client';

import { Button, EmptyState } from '@crm/ui';
import { CircleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';

export default function ErrorPage({ reset }: { reset: () => void }) {
  const t = useTranslations('errors');
  return (
    <EmptyState
      icon={CircleAlert}
      title={t('title')}
      description={t('generic')}
      actions={<Button onClick={reset}>{t('retry')}</Button>}
    />
  );
}
