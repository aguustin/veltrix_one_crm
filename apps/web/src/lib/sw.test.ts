import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Riesgo alto (E19 / D17): el service worker guarda datos del CRM en el dispositivo. Lo guardado no
 * debe sobrevivir a un cambio de sesión (otra persona en el mismo navegador), ni incluir lo marcado
 * `no-store`, ni mostrarse vencido.
 */
const ORIGIN = 'https://crm.test';
const source = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8');

type Req = { url: string; method: string; mode: string; headers: Headers };
type Handler = (event: FetchLike) => void;
interface FetchLike {
  request: Req;
  respondWith: (p: Promise<Response>) => void;
  waitUntil: (p: Promise<unknown>) => void;
}

function cacheStorage() {
  const stores = new Map<string, Map<string, Response>>();
  const key = (r: Req | string) => (typeof r === 'string' ? r : r.url);
  return {
    stores,
    open: (name: string) => {
      const store = stores.get(name) ?? new Map<string, Response>();
      stores.set(name, store);
      return Promise.resolve({
        match: (r: Req) => Promise.resolve(store.get(key(r))?.clone()),
        put: (r: Req, res: Response) => {
          store.set(key(r), res);
          return Promise.resolve();
        },
        delete: (r: Req) => Promise.resolve(store.delete(key(r))),
        keys: () => Promise.resolve([...store.keys()]),
      });
    },
    delete: (name: string) => Promise.resolve(stores.delete(name)),
    keys: () => Promise.resolve([...stores.keys()]),
  };
}

const basic = (body: string, init: ResponseInit = {}) => {
  const res = new Response(body, init);
  Object.defineProperty(res, 'type', { value: 'basic' });
  return res;
};

describe('service worker sin conexión', () => {
  let caches: ReturnType<typeof cacheStorage>;
  let network: (req: Req) => Promise<Response>;
  let onFetch: Handler;

  const req = (path: string, init: Partial<Req> & { headers?: Record<string, string> } = {}) => ({
    url: `${ORIGIN}${path}`,
    method: init.method ?? 'GET',
    mode: init.mode ?? 'cors',
    headers: new Headers(init.headers ?? {}),
  });

  /** Despacha un fetch y espera la respuesta y los efectos en segundo plano. */
  const dispatch = async (request: Req) => {
    let response: Promise<Response> | undefined;
    const waits: Promise<unknown>[] = [];
    onFetch({
      request,
      respondWith: (p) => (response = p),
      waitUntil: (p) => waits.push(p),
    });
    const result = response ? await response : undefined;
    await Promise.all(waits);
    return { handled: response !== undefined, response: result };
  };

  const json = (body: unknown, headers: Record<string, string> = {}) =>
    basic(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json', ...headers },
    });
  const offline = () => {
    network = () => Promise.reject(new TypeError('Failed to fetch'));
  };

  beforeEach(() => {
    vi.useRealTimers();
    caches = cacheStorage();
    const handlers: Record<string, Handler> = {};
    const self = {
      location: { origin: ORIGIN },
      clients: { claim: () => Promise.resolve() },
      addEventListener: (type: string, fn: Handler) => (handlers[type] = fn),
      skipWaiting: () => undefined,
    };
    network = () => Promise.resolve(json({ ok: true }));
    new Function('self', 'caches', 'fetch', source)(self, caches, (r: Req) => network(r));
    onFetch = handlers.fetch!;
  });

  it('muestra sin conexión lo consultado antes', async () => {
    network = () => Promise.resolve(json({ name: 'Norte SA' }));
    await dispatch(req('/api/customers/1'));
    offline();
    const { response } = await dispatch(req('/api/customers/1'));
    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual({ name: 'Norte SA' });

    // Lo que nunca se consultó responde "sin conexión" (no un error de red sin explicar).
    const missing = await dispatch(req('/api/customers/2'));
    expect(missing.response?.status).toBe(503);
    expect(await missing.response?.json()).toMatchObject({ code: 'offline' });
  });

  it('no guarda lo marcado no-store ni lo que no es JSON', async () => {
    network = () => Promise.resolve(json({ tickets: 3 }, { 'cache-control': 'no-store' }));
    await dispatch(req('/api/customers/1/ecosystem/support'));
    network = () =>
      Promise.resolve(
        basic('%PDF', { status: 200, headers: { 'content-type': 'application/pdf' } }),
      );
    await dispatch(req('/api/proposals/1/pdf'));
    offline();
    expect((await dispatch(req('/api/customers/1/ecosystem/support'))).response?.status).toBe(503);
    expect((await dispatch(req('/api/proposals/1/pdf'))).response?.status).toBe(503);
  });

  it('borra lo guardado al iniciar o cerrar sesión y ante un 401', async () => {
    const fill = async () => {
      network = () => Promise.resolve(json({ name: 'Norte SA' }));
      await dispatch(req('/api/customers/1'));
      network = () =>
        Promise.resolve(basic('<html>', { status: 200, headers: { 'content-type': 'text/html' } }));
      await dispatch(req('/customers/1', { mode: 'navigate' }));
      expect(caches.stores.get('crm-data-v2')?.size).toBe(1);
      expect(caches.stores.get('crm-pages-v2')?.size).toBe(1);
    };
    const empty = () => {
      expect(caches.stores.has('crm-data-v2')).toBe(false);
      expect(caches.stores.has('crm-pages-v2')).toBe(false);
    };

    await fill();
    const logout = await dispatch(req('/auth/logout', { method: 'POST', mode: 'navigate' }));
    expect(logout.handled).toBe(false);
    empty();

    await fill();
    await dispatch(req('/auth/login?returnTo=%2Fhome', { mode: 'navigate' }));
    empty();

    // Sesión revocada en la plataforma: la API responde 401.
    await fill();
    network = () => Promise.resolve(basic('{}', { status: 401 }));
    await dispatch(req('/api/me'));
    empty();
  });

  it('no muestra lo guardado hace más de 7 días', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T10:00:00Z'));
    await dispatch(req('/api/leads/1'));
    vi.setSystemTime(new Date('2026-12-09T10:00:00Z'));
    offline();
    expect((await dispatch(req('/api/leads/1'))).response?.status).toBe(503);
  });

  it('deja pasar la navegación interna de Next y los contadores de uso', async () => {
    expect((await dispatch(req('/customers/1', { headers: { rsc: '1' } }))).handled).toBe(false);
    expect((await dispatch(req('/api/usage/events', { method: 'POST' }))).handled).toBe(false);
    expect((await dispatch(req('/api/usage/events'))).handled).toBe(false);
  });
});
