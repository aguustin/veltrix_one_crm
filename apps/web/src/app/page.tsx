import { Banner, buttonClass, cn } from '@crm/ui';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Standalone } from '@/components/standalone';
import { SESSION_COOKIE, SIGNED_OUT_COOKIE } from '@/lib/cookies';
import { getMe } from '@/lib/api';

/** Entrada pública: con sesión válida va a /home; sin sesión ofrece iniciar sesión. */
export default async function RootPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const store = await cookies();
  if (store.has(SESSION_COOKIE)) {
    const me = await getMe();
    if (me) redirect('/home');
  }
  const t = await getTranslations();
  const { error } = await searchParams;
  const signedOut = store.has(SIGNED_OUT_COOKIE);
  return (
    <Standalone brand={t('app.shortName')}>
      <h1 className="sr-only">{t('app.productName')}</h1>
      {error ? (
        <div className="mb-4">
          <Banner tone="danger">{t('errors.generic')}</Banner>
        </div>
      ) : signedOut ? (
        <p className="text-ink-2 mb-4">{t('auth.signedOut')}</p>
      ) : null}
      <a href="/auth/login" className={cn(buttonClass('primary', 'lg'), 'w-full')}>
        {signedOut ? t('auth.signInAgain') : t('auth.signIn')}
      </a>
    </Standalone>
  );
}
