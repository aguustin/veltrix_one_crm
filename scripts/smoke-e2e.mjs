// Prueba de humo de punta a punta (navegador simulado) contra web + api + dev-platform en marcha.
// Cubre los criterios de E0: login, sesión, mutación con CSRF, refresco, logout y revocación remota.
// Uso: node scripts/smoke-e2e.mjs   (requiere `pnpm dev` levantado)
import assert from 'node:assert/strict';
import { createConnection } from 'node:net';

/** Como assert.match pero sin volcar el HTML completo al fallar. */
const contains = (html, re, msg) => assert.ok(re.test(html), msg ?? `no contiene ${re}`);

const WEB = process.env.WEB_BASE_URL ?? 'http://localhost:3000';
const PLATFORM = process.env.OIDC_ISSUER ?? 'http://localhost:4000';
const API_KEY = process.env.PLATFORM_API_KEY ?? 'dev-platform-api-key';

class Browser {
  jar = new Map(); // host -> Map(name -> value)
  cookies(url) {
    return this.jar.get(new URL(url).host) ?? new Map();
  }
  cookie(url, name) {
    return this.cookies(url).get(name);
  }
  async fetch(url, init = {}) {
    const jar = this.cookies(url);
    const res = await fetch(url, {
      ...init,
      redirect: 'manual',
      headers: { ...init.headers, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') },
    });
    for (const c of res.headers.getSetCookie()) {
      const [pair, ...attrs] = c.split(';');
      const i = pair.indexOf('=');
      const name = pair.slice(0, i).trim();
      const value = pair.slice(i + 1);
      const expired =
        attrs.some((a) => /max-age=0|expires=thu, 01 jan 1970/i.test(a.trim())) || value === '';
      if (expired) jar.delete(name);
      else jar.set(name, value);
      this.jar.set(new URL(url).host, jar);
    }
    return res;
  }
  /** Sigue redirecciones; devuelve la última respuesta y su URL. */
  async go(url, init) {
    let res = await this.fetch(url, init);
    let current = url;
    for (let i = 0; i < 15 && res.status >= 300 && res.status < 400; i++) {
      current = new URL(res.headers.get('location'), current).toString();
      res = await this.fetch(current);
    }
    return { res, url: current };
  }
}

async function login(browser, userId, orgId) {
  const { url } = await browser.go(`${WEB}/home`);
  assert.match(url, /\/interaction\//, 'sin sesión, /home redirige al login de la plataforma');
  const uid = new URL(url).pathname.split('/').pop();
  const res = await browser.fetch(`${PLATFORM}/interaction/${uid}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ userId, orgId }),
  });
  return browser.go(new URL(res.headers.get('location'), PLATFORM).toString());
}

const step = (name) => console.log(`✓ ${name}`);

/** Cliente RESP mínimo (sin dependencias) para manipular la sesión del BFF en la prueba de refresco. */
function redisCommand(...args) {
  const url = new URL(process.env.REDIS_URL ?? 'redis://localhost:6379');
  return new Promise((resolve, reject) => {
    const socket = createConnection(Number(url.port || 6379), url.hostname);
    let data = '';
    socket.on('data', (chunk) => {
      data += chunk.toString('utf8');
      const m = /^\$(-?\d+)\r\n/.exec(data);
      if (data.startsWith('+') || data.startsWith('-') || data.startsWith(':')) {
        socket.end();
        return data.startsWith('-') ? reject(new Error(data)) : resolve(data.slice(1).trim());
      }
      if (m && (m[1] === '-1' || Buffer.byteLength(data) >= m[0].length + Number(m[1]) + 2)) {
        socket.end();
        resolve(
          m[1] === '-1'
            ? null
            : Buffer.from(data)
                .subarray(Buffer.byteLength(m[0]), Buffer.byteLength(m[0]) + Number(m[1]))
                .toString('utf8'),
        );
      }
    });
    socket.on('error', reject);
    socket.write(
      `*${args.length}\r\n${args.map((a) => `$${Buffer.byteLength(a)}\r\n${a}\r\n`).join('')}`,
    );
  });
}

const ana = new Browser();
let { res, url } = await login(ana, 'usr_ana', 'org_acme');
assert.equal(new URL(url).pathname, '/home');
let html = await res.text();
contains(html, /Ana Gómez/);
contains(html, /Acme Distribución/);
assert.ok(ana.cookie(WEB, 'crm_session'), 'cookie de sesión');
step('login OIDC (PKCE) → sesión del BFF → /home con datos de /me');

const csrf = ana.cookie(WEB, 'crm_csrf');
res = await ana.fetch(`${WEB}/api/me/preferences`, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json', origin: WEB },
  body: JSON.stringify({ theme: 'dark' }),
});
assert.equal(res.status, 403, 'mutación sin token CSRF rechazada');
res = await ana.fetch(`${WEB}/api/me/preferences`, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json', origin: WEB, 'x-csrf-token': csrf },
  body: JSON.stringify({ theme: 'dark', locale: 'en' }),
});
assert.equal(res.status, 200, await res.clone().text());
html = await (await ana.fetch(`${WEB}/home`)).text();
contains(html, /data-theme="dark"/);
contains(html, /lang="en"/);
contains(html, /Hi, Ana/);
step('preferencias vía proxy /api con CSRF; tema e idioma aplicados');
await ana.fetch(`${WEB}/api/me/preferences`, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json', origin: WEB, 'x-csrf-token': csrf },
  body: JSON.stringify({ theme: 'system', locale: null }),
});

res = await ana.fetch(`${WEB}/api/me`);
assert.equal(res.status, 200);
step('proxy autenticado GET /api/me');

// Refresco: se fuerza el vencimiento del access token guardado en la sesión.
const sessionKey = `bff:session:${ana.cookie(WEB, 'crm_session')}`;
const stored = JSON.parse(await redisCommand('GET', sessionKey));
await redisCommand(
  'SET',
  sessionKey,
  JSON.stringify({ ...stored, accessTokenExpiresAt: 0 }),
  'KEEPTTL',
);
const concurrent = await Promise.all([1, 2, 3].map(() => ana.fetch(`${WEB}/api/me`)));
assert.deepEqual(
  concurrent.map((r) => r.status),
  [200, 200, 200],
  'refresco concurrente con lock',
);
const refreshed = JSON.parse(await redisCommand('GET', sessionKey));
assert.ok(refreshed.accessTokenExpiresAt > Date.now() / 1000, 'nuevo access token');
assert.notEqual(refreshed.accessToken, stored.accessToken);
step('refresco del access token (rotación del refresh token, requests concurrentes)');

// Logout iniciado por el CRM → end_session de la plataforma.
res = await ana.fetch(`${WEB}/auth/logout`, {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded', origin: WEB },
  body: new URLSearchParams({ csrf }),
});
assert.equal(res.status, 303);
assert.match(res.headers.get('location'), /\/session\/end/);
res = await ana.fetch(`${WEB}/api/me`);
assert.equal(res.status, 401, 'tras logout la sesión local no existe');
step('logout (RP-initiated) elimina la sesión del BFF');

// Revocación remota desde la plataforma → back-channel logout.
const bruno = new Browser();
await login(bruno, 'usr_ana', 'org_globex');
assert.equal((await bruno.fetch(`${WEB}/api/me`)).status, 200);
res = await fetch(`${PLATFORM}/admin/api/revoke-sessions`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-api-key': API_KEY },
  body: JSON.stringify({ userId: 'usr_ana' }),
});
assert.equal(res.status, 200);
assert.equal((await bruno.fetch(`${WEB}/api/me`)).status, 401, 'sesión revocada por back-channel');
step('revocación remota (back-channel logout) cierra la sesión de inmediato');

// Usuario sin acceso al CRM.
const carla = new Browser();
({ res } = await login(carla, 'usr_carla', 'org_acme'));
html = await res.text();
contains(html, /no tiene acceso al CRM|have access to the CRM/);
step('usuario sin acceso al CRM ve la pantalla de acceso denegado');

console.log('\nSmoke E2E OK');
