'use client';

import type { PushConfig } from '@crm/contracts';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { api } from './client-api';

export type PushState = 'unsupported' | 'unavailable' | 'denied' | 'off' | 'on';

const supported = () =>
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  'PushManager' in window &&
  'Notification' in window;

const keyBytes = (base64: string): Uint8Array<ArrayBuffer> => {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4))
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
};

/** E13: avisos push en este navegador (PWA). El servidor sin claves VAPID no ofrece el canal. */
export function usePush() {
  const config = useQuery({ queryKey: ['push-config'], queryFn: () => api<PushConfig>('me/push') });
  const [state, setState] = useState<PushState>('off');
  const [busy, setBusy] = useState(false);
  const publicKey = config.data?.publicKey ?? null;

  const refresh = useCallback(async () => {
    if (!supported()) return setState('unsupported');
    if (config.data && !publicKey) return setState('unavailable');
    if (Notification.permission === 'denied') return setState('denied');
    const registration = await navigator.serviceWorker.getRegistration('/');
    const subscription = await registration?.pushManager.getSubscription();
    setState(subscription ? 'on' : 'off');
  }, [config.data, publicKey]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const enable = useCallback(async () => {
    if (!publicKey) return;
    setBusy(true);
    try {
      if ((await Notification.requestPermission()) !== 'granted') return;
      const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      await navigator.serviceWorker.ready;
      const subscription =
        (await registration.pushManager.getSubscription()) ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: keyBytes(publicKey),
        }));
      const json = subscription.toJSON();
      await api('me/push-subscriptions', {
        method: 'POST',
        body: { endpoint: subscription.endpoint, keys: json.keys },
      });
    } finally {
      setBusy(false);
      await refresh();
    }
  }, [publicKey, refresh]);

  const disable = useCallback(async () => {
    setBusy(true);
    try {
      const registration = await navigator.serviceWorker.getRegistration('/');
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        await api('me/push-subscriptions', {
          method: 'DELETE',
          body: { endpoint: subscription.endpoint },
        });
        await subscription.unsubscribe();
      }
    } finally {
      setBusy(false);
      await refresh();
    }
  }, [refresh]);

  return { state, busy, enable, disable };
}
