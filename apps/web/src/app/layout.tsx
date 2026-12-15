import type { Metadata, Viewport } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { Providers } from '@/components/providers';
import { getMe } from '@/lib/api';
import './globals.css';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('app');
  return { title: { default: t('productName'), template: `%s · ${t('shortName')}` } };
}

export const viewport: Viewport = { viewportFit: 'cover' };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  const me = await getMe();
  const preferences = me?.ok ? me.data.preferences : null;
  const theme = preferences?.theme ?? 'system';
  return (
    // "system" no fija atributo: decide prefers-color-scheme (sin parpadeo en el primer render).
    <html
      lang={locale}
      data-theme={theme === 'system' ? undefined : theme}
      data-density={preferences?.density}
    >
      <body>
        <NextIntlClientProvider>
          <Providers>{children}</Providers>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
