'use client';

import { Banner, PageHeader, Skeleton, toast } from '@crm/ui';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { useCompleteMailbox } from '@/lib/mailbox';

/** Vuelta de Google o Microsoft: completa la conexión y regresa a Preferencias. */
export function MailboxCallback() {
  const t = useTranslations('settings.mailbox');
  const params = useSearchParams();
  const router = useRouter();
  const complete = useCompleteMailbox();
  const started = useRef(false);
  const code = params.get('code');
  const state = params.get('state');
  const denied = params.get('error');

  useEffect(() => {
    // El código sirve una sola vez: no se repite si React vuelve a montar.
    if (started.current || denied || !code || !state) return;
    started.current = true;
    complete.mutate(
      { code, state },
      {
        onSuccess: () => {
          toast({ title: t('connected') });
          router.replace('/settings/me');
        },
      },
    );
  }, [code, state, denied, complete, router, t]);

  const failed = denied || !code || !state || complete.isError;
  return (
    <>
      <PageHeader title={t('title')} />
      {failed ? (
        <Banner tone="danger">
          <span>{denied ? t('denied') : t('failed')} </span>
          <Link href="/settings/me" className="underline">
            {t('back')}
          </Link>
        </Banner>
      ) : (
        <Skeleton className="h-24 max-w-160" />
      )}
    </>
  );
}
