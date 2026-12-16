'use client';

import { Card, PageHeader } from '@crm/ui';
import { useTranslations } from 'next-intl';
import { Inbox } from './inbox';

export function NotificationsPage() {
  const t = useTranslations('notifications');
  return (
    <div className="max-w-180">
      <PageHeader title={t('title')} />
      <Card>
        <Inbox />
      </Card>
    </div>
  );
}
