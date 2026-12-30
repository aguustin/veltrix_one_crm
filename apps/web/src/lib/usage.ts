'use client';

import {
  USAGE_LIMITS,
  type RecordUsage,
  type UsageDevice,
  type UsageEvent,
  type UsageMode,
  type UsageOs,
} from '@crm/contracts';
import { csrfToken } from './client-api';

/**
 * E19 (D43): contadores de uso de la PWA. Se acumulan en el navegador por día y acción y se envían
 * agregados. No llevan quién, qué registro ni un identificador del navegador.
 */
const QUEUE_KEY = 'crm.usage.queue';
const ACTIVE_KEY = 'crm.usage.active';
const MAX_KEYS = 50;

type Queue = Record<string, number>; // `${día}|${acción}` → cantidad

const localDay = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function read(): Queue {
  try {
    const raw = JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '{}') as unknown;
    return raw && typeof raw === 'object' ? (raw as Queue) : {};
  } catch {
    return {};
  }
}

function write(queue: Queue) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
  } catch {
    // Sin almacenamiento (modo privado lleno): se pierde el contador, no la acción.
  }
}

export function track(event: UsageEvent): void {
  if (typeof window === 'undefined') return;
  const queue = read();
  const key = `${localDay()}|${event}`;
  if (!(key in queue) && Object.keys(queue).length >= MAX_KEYS) return;
  queue[key] = Math.min((queue[key] ?? 0) + 1, 100);
  write(queue);
}

/** Una vez por día y por navegador. */
export function trackActive(): void {
  const today = localDay();
  try {
    if (localStorage.getItem(ACTIVE_KEY) === today) return;
    localStorage.setItem(ACTIVE_KEY, today);
  } catch {
    return;
  }
  track('active');
}

export function usageContext(): Pick<RecordUsage, 'device' | 'os' | 'mode'> {
  const ua = navigator.userAgent;
  const touchMac = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
  const os: UsageOs =
    /iPhone|iPad|iPod/.test(ua) || touchMac ? 'ios' : /Android/.test(ua) ? 'android' : 'other';
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const short = Math.min(window.screen.width, window.screen.height);
  const device: UsageDevice = !coarse ? 'desktop' : short < 600 ? 'mobile' : 'tablet';
  const standalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  const mode: UsageMode = standalone ? 'installed' : 'browser';
  return { device, os, mode };
}

let flushing = false;

/** Envía lo acumulado. Si falla (sin conexión), queda para el próximo intento. */
export async function flushUsage(): Promise<void> {
  if (flushing || !navigator.onLine) return;
  const queue = read();
  const oldest = localDay(new Date(Date.now() - USAGE_LIMITS.backfillDays * 86_400_000));
  const items = Object.entries(queue)
    .map(([key, count]) => {
      const [day = '', event = ''] = key.split('|');
      return { day, event: event as UsageEvent, count };
    })
    .filter((i) => i.day >= oldest && i.count > 0);
  if (items.length === 0) {
    if (Object.keys(queue).length) write({});
    return;
  }
  flushing = true;
  try {
    const body: RecordUsage = { ...usageContext(), items };
    const response = await fetch('/api/usage/events', {
      method: 'POST',
      keepalive: true,
      headers: { 'content-type': 'application/json', 'x-csrf-token': csrfToken() },
      body: JSON.stringify(body),
    });
    // Enviado o rechazado por inválido: no se reintenta. Lo nuevo de mientras se conserva.
    if (response.ok || (response.status >= 400 && response.status < 500)) {
      const now = read();
      for (const i of items) {
        const key = `${i.day}|${i.event}`;
        const left = (now[key] ?? 0) - i.count;
        if (left > 0) now[key] = left;
        else delete now[key];
      }
      write(now);
    }
  } catch {
    // Sin red: queda en cola.
  } finally {
    flushing = false;
  }
}
