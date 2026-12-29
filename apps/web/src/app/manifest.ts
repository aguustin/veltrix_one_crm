import type { MetadataRoute } from 'next';
import { getTranslations } from 'next-intl/server';

/** E13: instalable como aplicación (PWA) para recibir avisos push. */
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const t = await getTranslations('app');
  return {
    name: t('productName'),
    short_name: t('shortName'),
    start_url: '/home',
    scope: '/',
    display: 'standalone',
    background_color: '#f6f7f9',
    theme_color: '#4f46e5',
    icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
  };
}
