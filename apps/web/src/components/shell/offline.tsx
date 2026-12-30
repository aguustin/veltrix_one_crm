'use client';

import { Banner } from '@crm/ui';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { flushUsage, track, trackActive } from '@/lib/usage';
import { useOnline } from '@/lib/use-online';

/**
 * E19 / D17: lectura sin conexión. El service worker guarda lo que se consultó; sin conexión se
 * muestra con este aviso y los cambios se rechazan (`api`). Se borra al iniciar o cerrar sesión.
 */
export function OfflineBanner() {
  const t = useTranslations('offline');
  const online = useOnline();
  const pathname = usePathname();
  const counted = useRef(new Set<string>());
  useEffect(() => {
    if (online || counted.current.has(pathname)) return;
    counted.current.add(pathname);
    track('offline_view');
  }, [online, pathname]);
  if (online) return null;
  return (
    <div className="mb-4">
      <Banner tone="warn">
        <p className="font-medium">{t('title')}</p>
        <p className="text-ink-2">{t('body')}</p>
      </Banner>
    </div>
  );
}

/** Registra el service worker y envía los contadores de uso (E19). */
export function PwaSupport() {
  const online = useOnline();
  useEffect(() => {
    if ('serviceWorker' in navigator)
      void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);
    trackActive();
    const installed = () => track('app_installed');
    // Al volver a la pestaña puede ser otro día: se cuenta como activo una vez por día.
    const hidden = () =>
      document.visibilityState === 'hidden' ? void flushUsage() : trackActive();
    window.addEventListener('appinstalled', installed);
    document.addEventListener('visibilitychange', hidden);
    const timer = window.setInterval(() => void flushUsage(), 60_000);
    void flushUsage();
    return () => {
      window.removeEventListener('appinstalled', installed);
      document.removeEventListener('visibilitychange', hidden);
      window.clearInterval(timer);
    };
  }, []);
  useEffect(() => {
    if (online) void flushUsage();
  }, [online]);
  return null;
}
