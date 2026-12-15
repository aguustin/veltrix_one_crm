import { buttonClass, EmptyState } from '@crm/ui';
import { SearchX } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

export default async function NotFound() {
  const t = await getTranslations();
  return (
    <EmptyState
      icon={SearchX}
      title={t('errors.notFoundTitle')}
      description={t('errors.notFoundBody')}
      actions={
        <Link href="/home" className={buttonClass()}>
          {t('module.backHome')}
        </Link>
      }
    />
  );
}
