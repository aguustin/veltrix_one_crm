'use client';

import { Card } from '@crm/ui';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ActivityPanel } from './panel';

/** El panel como página: para abrir desde un correo, un aviso o un enlace compartido. */
export function ActivityDetailPage({ id }: { id: string }) {
  const t = useTranslations('activities');
  const router = useRouter();
  return (
    <div className="mx-auto max-w-180">
      <h1 className="sr-only">{t('panel')}</h1>
      <Link
        href="/activities"
        className="text-ink-2 hover:text-ink mb-3 inline-flex items-center gap-1 rounded-sm text-sm"
      >
        <ArrowLeft size={16} strokeWidth={1.5} aria-hidden />
        {t('backToAgenda')}
      </Link>
      <Card>
        <ActivityPanel id={id} onClose={() => router.push('/activities')} />
      </Card>
    </div>
  );
}
