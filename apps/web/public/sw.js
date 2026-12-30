/*
 * Veltrix One · CRM: service worker.
 * - E13: avisos Web Push.
 * - E19 / D17: lectura sin conexión. Se guarda lo que se consultó (páginas y datos de la API) y,
 *   sin conexión, se responde con eso. Nunca se guarda lo marcado `no-store`, lo que no es JSON ni
 *   las rutas de sesión. Todo se borra al iniciar o cerrar sesión y ante un 401.
 */
const VERSION = 'v2';
const STATIC = `crm-static-${VERSION}`;
const PAGES = `crm-pages-${VERSION}`;
const DATA = `crm-data-${VERSION}`;
const LIMITS = { [PAGES]: 60, [DATA]: 400 };
/** Lo guardado no se muestra pasados estos días. */
const MAX_AGE_MS = 7 * 86_400_000;
const STORED_AT = 'x-crm-stored-at';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      const keep = new Set([STATIC, PAGES, DATA]);
      for (const name of await caches.keys()) {
        if (name.startsWith('crm-') && !keep.has(name)) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  ),
);

/** Datos de la sesión: se borran al cambiar de sesión. */
const clearSessionData = () => Promise.all([caches.delete(PAGES), caches.delete(DATA)]);

const storable = (response) => {
  if (!response.ok || response.redirected || response.type !== 'basic') return false;
  return !/no-store/i.test(response.headers.get('cache-control') ?? '');
};

async function store(cacheName, request, response) {
  const headers = new Headers(response.headers);
  headers.set(STORED_AT, String(Date.now()));
  const body = await response.blob();
  const cache = await caches.open(cacheName);
  await cache.delete(request);
  await cache.put(request, new Response(body, { status: response.status, headers }));
  const keys = await cache.keys();
  for (const old of keys.slice(0, Math.max(0, keys.length - LIMITS[cacheName]))) {
    await cache.delete(old);
  }
}

async function stored(cacheName, request) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  if (!hit) return null;
  if (Date.now() - Number(hit.headers.get(STORED_AT) ?? 0) > MAX_AGE_MS) {
    await cache.delete(request);
    return null;
  }
  return hit;
}

const offlineProblem = () =>
  new Response(
    JSON.stringify({ type: 'about:blank', title: 'offline', status: 503, code: 'offline' }),
    {
      status: 503,
      headers: { 'content-type': 'application/problem+json' },
    },
  );

const offlinePage = () =>
  new Response(
    '<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>Veltrix One · CRM</title><body style="font-family:system-ui,sans-serif;padding:24px;max-width:480px;margin:auto">' +
      '<h1 style="font-size:18px">Sin conexión</h1><p>Esta página no se abrió antes en este dispositivo, así que no hay datos guardados para mostrar. Vuelve a intentarlo cuando tengas conexión.</p>' +
      '<p><a href="/home">Ir al inicio</a></p></body></html>',
    { status: 503, headers: { 'content-type': 'text/html; charset=utf-8' } },
  );

/** Red primero; sin red, lo guardado. */
async function networkFirst(event, cacheName, fallback) {
  const { request } = event;
  try {
    const response = await fetch(request);
    if (response.status === 401) event.waitUntil(clearSessionData());
    else if (
      storable(response) &&
      (cacheName === PAGES || /json/.test(response.headers.get('content-type') ?? ''))
    ) {
      event.waitUntil(store(cacheName, request, response.clone()));
    }
    return response;
  } catch {
    return (await stored(cacheName, request)) ?? fallback();
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(STATIC);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Iniciar o cerrar sesión (también otra persona en el mismo navegador): se borra lo guardado.
  if (url.pathname.startsWith('/auth/')) {
    event.waitUntil(clearSessionData());
    return;
  }
  if (request.method !== 'GET') return;
  if ((request.headers.get('accept') ?? '').includes('text/event-stream')) return;

  if (url.pathname.startsWith('/_next/static/') || url.pathname === '/icon.svg') {
    event.respondWith(cacheFirst(request));
    return;
  }
  // Navegación interna de Next: sin red falla y Next recarga la página, que sí está guardada.
  if (request.headers.get('rsc') === '1' || url.searchParams.has('_rsc')) return;

  if (url.pathname.startsWith('/api/')) {
    if (url.pathname.startsWith('/api/usage/')) return;
    event.respondWith(networkFirst(event, DATA, offlineProblem));
    return;
  }
  if (request.mode === 'navigate' && !url.pathname.startsWith('/t/')) {
    event.respondWith(networkFirst(event, PAGES, offlinePage));
  }
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = typeof data.title === 'string' ? data.title : 'Veltrix One · CRM';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof data.body === 'string' ? data.body : '',
      tag: typeof data.tag === 'string' ? data.tag : undefined,
      icon: '/icon.svg',
      data: { url: typeof data.url === 'string' ? data.url : '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url ?? '/', self.location.origin);
  // Sólo se abren direcciones del propio CRM.
  const url = target.origin === self.location.origin ? target.href : self.location.origin;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          return client.navigate(url).then((c) => (c ?? client).focus());
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
