import { generateKeyPairSync } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';
import express from 'express';
import Provider from 'oidc-provider';
import { ClientRegistry, clientCredentials } from './clients.js';
import { EventEmitter } from './events.js';
import { esc, page } from './html.js';
import { PLANS } from './seed.js';
import { Store } from './store.js';
import { mountEcosystem } from './ecosystem.js';
import { mountWhatsApp } from './whatsapp.js';

const rootEnv = fileURLToPath(new URL('../../../.env', import.meta.url));
if (existsSync(rootEnv)) loadEnv({ path: rootEnv, quiet: true });

const env = (name, fallback) => process.env[name] ?? fallback;
const PORT = Number(env('DEV_PLATFORM_PORT', 4000));
const ISSUER = env('OIDC_ISSUER', `http://localhost:${PORT}`);
const AUDIENCE = env('OIDC_AUDIENCE', 'veltrix-crm');
const WEB_BASE_URL = env('WEB_BASE_URL', 'http://localhost:3000');
const API_KEY = env('PLATFORM_API_KEY', 'dev-platform-api-key');
const RESOURCE_SCOPE = 'crm.api';
/** Indicador de recurso (RFC 8707, debe ser URI absoluta); la audiencia del token es OIDC_AUDIENCE. */
const RESOURCE = 'urn:veltrix:crm';

const store = new Store();
const events = new EventEmitter({
  url: env('CRM_PLATFORM_EVENTS_URL', 'http://localhost:3001/api/v1/integrations/platform/events'),
  secret: env('PLATFORM_EVENTS_SECRET', 'dev-platform-events-secret'),
});

/** grantId → organización elegida al iniciar sesión (la "organización activa" de C01). */
const grantOrganization = new Map();
/** Sesiones conocidas por usuario, para la revocación remota (C06). */
const sessionsByAccount = new Map();

// Claves efímeras: al reiniciar, los tokens anteriores dejan de validar (comportamiento esperado en desarrollo).
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const signingKey = {
  ...privateKey.export({ format: 'jwk' }),
  kid: `dev-${Date.now()}`,
  use: 'sig',
  alg: 'RS256',
};

/** E14: clientes de API simulados (Client Credentials), firmados con la misma clave. */
const apiClients = new ClientRegistry({ issuer: ISSUER, audience: AUDIENCE, jwk: signingKey });
/** Último secreto creado desde la consola: se muestra una vez. */
let lastCreatedClient = null;

const provider = new Provider(ISSUER, {
  clients: [
    {
      client_id: env('OIDC_CLIENT_ID', 'veltrix-crm-web'),
      client_secret: env('OIDC_CLIENT_SECRET', 'dev-crm-web-secret'),
      redirect_uris: [`${WEB_BASE_URL}/auth/callback`],
      post_logout_redirect_uris: [`${WEB_BASE_URL}/`],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'client_secret_basic',
      backchannel_logout_uri: env(
        'CRM_BACKCHANNEL_LOGOUT_URL',
        `${WEB_BASE_URL}/auth/backchannel-logout`,
      ),
      backchannel_logout_session_required: true,
    },
  ],
  jwks: { keys: [signingKey] },
  cookies: { keys: ['dev-platform-cookie-key-not-secret'] },
  pkce: { required: () => true },
  scopes: ['openid', 'profile', 'email', 'offline_access'],
  claims: { openid: ['sub'], profile: ['name', 'locale', 'zoneinfo', 'picture'], email: ['email'] },
  ttl: {
    AccessToken: 300,
    AuthorizationCode: 60,
    IdToken: 300,
    RefreshToken: 8 * 3600,
    Session: 8 * 3600,
    Grant: 8 * 3600,
    Interaction: 600,
  },
  interactions: { url: (_ctx, interaction) => `/interaction/${interaction.uid}` },
  features: {
    devInteractions: { enabled: false },
    revocation: { enabled: true },
    backchannelLogout: { enabled: true },
    rpInitiatedLogout: {
      enabled: true,
      // Confirma automáticamente el cierre de sesión pedido por el CRM.
      logoutSource: async (ctx, form) => {
        ctx.body = page(
          'Cerrando sesión',
          `${form.replace('</form>', '<input type="hidden" name="logout" value="yes"></form>')}
<p class="muted">Cerrando sesión…</p><script>document.forms[0].submit()</script>`,
        );
      },
    },
    resourceIndicators: {
      enabled: true,
      defaultResource: async () => RESOURCE,
      useGrantedResource: async () => true,
      getResourceServerInfo: async (_ctx, resource) => {
        if (resource !== RESOURCE) throw new Provider.errors.InvalidTarget();
        return {
          scope: RESOURCE_SCOPE,
          audience: AUDIENCE,
          accessTokenTTL: 300,
          accessTokenFormat: 'jwt',
          jwt: { sign: { alg: 'RS256' } },
        };
      },
    },
  },
  // Refresh token sin exigir prompt=consent (simplificación de desarrollo; C01 lo define la plataforma).
  issueRefreshToken: async (_ctx, client) => client.grantTypeAllowed('refresh_token'),
  findAccount: async (_ctx, id) => {
    const user = store.users[id];
    if (!user) return undefined;
    return {
      accountId: id,
      claims: async () => ({
        sub: id,
        name: user.name,
        email: user.email,
        locale: user.locale,
        zoneinfo: user.timezone,
      }),
    };
  },
  /** Claims CONCEPTUALES de C01 en el access token: org_id, platform_roles, product_access. */
  extraTokenClaims: async (_ctx, token) => {
    if (token.kind !== 'AccessToken') return undefined;
    const orgId = grantOrganization.get(token.grantId);
    const user = store.users[token.accountId];
    const membership = orgId ? store.membership(orgId, token.accountId) : null;
    return {
      ...(orgId ? { org_id: orgId } : {}),
      platform_roles: membership?.roles ?? [],
      product_access:
        membership && store.org(orgId)?.products.crm?.enabled ? membership.products : [],
      name: user?.name,
      email: user?.email,
      locale: user?.locale,
      zoneinfo: user?.timezone,
    };
  },
  renderError: async (ctx, out) => {
    ctx.type = 'html';
    ctx.body = page('Error', `<h1>Error</h1><pre>${esc(JSON.stringify(out, null, 2))}</pre>`);
  },
});
provider.proxy = true;

provider.on('authorization.success', (ctx) => {
  const { session, client } = ctx.oidc;
  if (!session?.accountId || !client) return;
  const list = sessionsByAccount.get(session.accountId) ?? [];
  list.push({
    sessionId: session.id,
    clientId: client.clientId,
    sid: session.sidFor(client.clientId),
    grantId: session.grantIdFor(client.clientId),
  });
  sessionsByAccount.set(session.accountId, list);
});

/** Revocación remota (C06): back-channel logout a los clientes y destrucción de sesiones y grants. */
async function revokeSessions(userId) {
  const list = sessionsByAccount.get(userId) ?? [];
  sessionsByAccount.delete(userId);
  for (const s of list) {
    const client = await provider.Client.find(s.clientId);
    await client
      ?.backchannelLogout(userId, s.sid)
      .catch((err) => console.warn(`[dev-platform] back-channel logout: ${err.message}`));
    await (await provider.Grant.find(s.grantId))?.destroy();
    await (await provider.Session.find(s.sessionId))?.destroy();
  }
  return list.length;
}

const app = express();
app.disable('x-powered-by');

// ── Interacción de login: elegir usuario y organización activa ───────────────
app.get('/interaction/:uid', async (req, res, next) => {
  try {
    const details = await provider.interactionDetails(req, res);
    const rows = Object.values(store.users)
      .map((u) => {
        const orgs = store
          .membershipsOf(u.id)
          .map((m) => {
            const org = store.org(m.orgId);
            const crm = org.products.crm?.enabled
              ? m.products.includes('crm')
                ? 'CRM habilitado'
                : 'sin acceso al CRM'
              : 'CRM no contratado';
            return `<form method="post" action="/interaction/${esc(details.uid)}/login">
<input type="hidden" name="userId" value="${esc(u.id)}"><input type="hidden" name="orgId" value="${esc(m.orgId)}">
<button type="submit">${esc(org.name)}</button> <span class="muted">${esc(m.roles.join(', '))} · ${esc(crm)} · ${esc(org.status)}</span></form><br>`;
          })
          .join('');
        return `<div class="card"><strong>${esc(u.name)}</strong> <span class="muted">${esc(u.email)} · ${esc(u.status)}</span><div>${orgs}</div></div>`;
      })
      .join('');
    res.type('html').send(
      page(
        'Iniciar sesión',
        `<h1>Iniciar sesión</h1><p>Elige usuario y organización activa.</p>${rows}
<form method="post" action="/interaction/${esc(details.uid)}/abort"><button type="submit">Cancelar</button></form>`,
      ),
    );
  } catch (err) {
    next(err);
  }
});

app.post(
  '/interaction/:uid/login',
  express.urlencoded({ extended: false }),
  async (req, res, next) => {
    try {
      const details = await provider.interactionDetails(req, res);
      const { userId, orgId } = req.body;
      const user = store.users[userId];
      if (!user || user.status !== 'active' || !store.membership(orgId, userId)) {
        return res
          .status(400)
          .type('html')
          .send(page('Error', '<p>Usuario inactivo o sin membresía.</p>'));
      }
      const grant = new provider.Grant({ accountId: userId, clientId: details.params.client_id });
      grant.addOIDCScope('openid profile email offline_access');
      grant.addResourceScope(RESOURCE, RESOURCE_SCOPE);
      const grantId = await grant.save();
      grantOrganization.set(grantId, orgId);
      await provider.interactionFinished(
        req,
        res,
        { login: { accountId: userId, amr: ['pwd'] }, consent: { grantId } },
        { mergeWithLastSubmission: false },
      );
    } catch (err) {
      next(err);
    }
  },
);

app.post('/interaction/:uid/abort', async (req, res, next) => {
  try {
    await provider.interactionFinished(
      req,
      res,
      { error: 'access_denied', error_description: 'Cancelado' },
      { mergeWithLastSubmission: false },
    );
  } catch (err) {
    next(err);
  }
});

// ── Directorio (C02–C05, formas conceptuales) ────────────────────────────────
const directory = express.Router();
directory.use((req, res, next) =>
  req.get('x-api-key') === API_KEY ? next() : res.status(401).json({ error: 'unauthorized' }),
);
directory.get('/organizations/:orgId', (req, res) => {
  const org = store.org(req.params.orgId);
  if (!org) return res.status(404).json({ error: 'not_found' });
  res.json({
    id: org.id,
    name: org.name,
    status: org.status,
    locale: org.locale,
    timezone: org.timezone,
  });
});
directory.get('/organizations/:orgId/entitlements', (req, res) => {
  if (!store.org(req.params.orgId)) return res.status(404).json({ error: 'not_found' });
  res.json(store.entitlements(req.params.orgId, req.query.product ?? 'crm'));
});
directory.get('/organizations/:orgId/members', (req, res) => {
  if (!store.org(req.params.orgId)) return res.status(404).json({ error: 'not_found' });
  const all = store.members(req.params.orgId, req.query.product ?? 'crm');
  const start = Number(req.query.cursor ?? 0) || 0;
  const size = 100;
  res.json({
    items: all.slice(start, start + size),
    nextCursor: start + size < all.length ? String(start + size) : null,
  });
});
directory.get('/organizations/:orgId/members/:userId', (req, res) => {
  const member = store.member(req.params.orgId, req.params.userId, req.query.product ?? 'crm');
  if (!member) return res.status(404).json({ error: 'not_found' });
  res.json(member);
});
app.use('/directory', directory);

// ── E14: tokens de clientes de API (C11, forma conceptual) ───────────────────
app.post(
  '/integrations/token',
  express.urlencoded({ extended: false }),
  express.json(),
  (req, res) => {
    const out = apiClients.token(
      clientCredentials(req),
      req.body ?? {},
      (orgId) => store.org(orgId)?.status === 'active' && store.org(orgId)?.products.crm?.enabled,
    );
    res.status(out.status).set('cache-control', 'no-store').json(out.body);
  },
);

// ── Administración simulada: cambios + eventos firmados ──────────────────────
const actions = {
  'crm-enable': ({ orgId, plan }) => {
    const p = store.org(orgId).products.crm;
    Object.assign(p, { enabled: true, plan: plan ?? p.plan ?? 'starter' });
    return events.emit('product.enabled', { organizationId: orgId });
  },
  'crm-disable': ({ orgId }) => {
    store.org(orgId).products.crm.enabled = false;
    return events.emit('product.disabled', { organizationId: orgId });
  },
  'org-suspend': ({ orgId }) => {
    store.org(orgId).status = 'suspended';
    return events.emit('organization.suspended', { organizationId: orgId });
  },
  'org-reactivate': ({ orgId }) => {
    store.org(orgId).status = 'active';
    return events.emit('organization.reactivated', { organizationId: orgId });
  },
  'set-plan': ({ orgId, plan }) => {
    if (!PLANS[plan]) throw new Error(`Plan desconocido: ${plan}`);
    store.org(orgId).products.crm.plan = plan;
    return events.emit('entitlements.changed', { organizationId: orgId });
  },
  'access-grant': ({ orgId, userId }) => {
    const m = store.membership(orgId, userId);
    if (!m.products.includes('crm')) m.products.push('crm');
    return events.emit('product_access.granted', { organizationId: orgId, userId });
  },
  'access-revoke': ({ orgId, userId }) => {
    const m = store.membership(orgId, userId);
    m.products = m.products.filter((p) => p !== 'crm');
    return events.emit('product_access.revoked', { organizationId: orgId, userId });
  },
  'user-deactivate': async ({ userId }) => {
    store.users[userId].status = 'deactivated';
    await revokeSessions(userId);
    return Promise.all(
      store
        .membershipsOf(userId)
        .map((m) => events.emit('user.deactivated', { organizationId: m.orgId, userId })),
    );
  },
  'user-reactivate': ({ userId }) => {
    store.users[userId].status = 'active';
    return Promise.all(
      store
        .membershipsOf(userId)
        .map((m) => events.emit('user.updated', { organizationId: m.orgId, userId })),
    );
  },
  'membership-remove': ({ orgId, userId }) => {
    store.memberships = store.memberships.filter(
      (m) => !(m.orgId === orgId && m.userId === userId),
    );
    return events.emit('membership.removed', { organizationId: orgId, userId });
  },
  'membership-add': ({ orgId, userId }) => {
    if (!store.membership(orgId, userId))
      store.memberships.push({ orgId, userId, roles: ['member'], products: ['crm'] });
    return events.emit('membership.added', { organizationId: orgId, userId });
  },
  'revoke-sessions': async ({ userId }) => ({ revoked: await revokeSessions(userId) }),
  'org-updated': ({ orgId }) => events.emit('organization.updated', { organizationId: orgId }),
  'api-client-create': ({ orgId, name }) => {
    lastCreatedClient = { orgId, name, ...apiClients.create(orgId, name) };
    return { clientId: lastCreatedClient.clientId, clientSecret: lastCreatedClient.clientSecret };
  },
  'api-client-revoke': ({ clientId }) => apiClients.revoke(clientId),
};

async function runAction(name, params) {
  const action = actions[name];
  if (!action) throw Object.assign(new Error(`Acción desconocida: ${name}`), { status: 404 });
  if (params.orgId && !store.org(params.orgId))
    throw Object.assign(new Error('Organización desconocida'), { status: 404 });
  if (params.userId && !store.users[params.userId])
    throw Object.assign(new Error('Usuario desconocido'), { status: 404 });
  return action(params);
}

app.post('/admin/api/:action', express.json(), async (req, res) => {
  if (req.get('x-api-key') !== API_KEY) return res.status(401).json({ error: 'unauthorized' });
  try {
    res.json({ ok: true, result: await runAction(req.params.action, req.body ?? {}) });
  } catch (err) {
    res.status(err.status ?? 400).json({ error: err.message });
  }
});

// Formularios de la consola (herramienta local, sin autenticación: no exponer fuera de localhost).
app.post('/admin/actions/:action', express.urlencoded({ extended: false }), async (req, res) => {
  try {
    await runAction(req.params.action, req.body);
    res.redirect(303, '/admin');
  } catch (err) {
    res
      .status(err.status ?? 400)
      .type('html')
      .send(page('Error', `<p>${esc(err.message)}</p><a href="/admin">Volver</a>`));
  }
});

/** E16: Cloud API de WhatsApp simulada (Graph y webhooks firmados). */
const whatsapp = mountWhatsApp(app, {
  port: PORT,
  webhookUrl: env(
    'CRM_WHATSAPP_WEBHOOK_URL',
    'http://localhost:3001/api/v1/integrations/whatsapp/webhook',
  ),
  appSecret: env('WHATSAPP_APP_SECRET', 'dev-whatsapp-app-secret'),
});

/** E17: identidad global, políticas, Commerce, Desk y Projects simulados. */
const ecosystem = mountEcosystem(app, { apiKey: API_KEY, events });

const button = (action, params, label) =>
  `<form method="post" action="/admin/actions/${action}">${Object.entries(params)
    .map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`)
    .join('')}<button type="submit">${esc(label)}</button></form>`;

app.get(['/', '/admin'], (_req, res) => {
  const orgs = Object.values(store.organizations)
    .map((o) => {
      const crm = o.products.crm;
      const members = store.memberships
        .filter((m) => m.orgId === o.id)
        .map((m) => {
          const u = store.users[m.userId];
          const has = m.products.includes('crm');
          return `<tr><td>${esc(u.name)} <span class="muted">${esc(u.id)}</span></td><td>${esc(m.roles.join(', '))}</td><td>${has ? 'sí' : 'no'}</td><td>
${has ? button('access-revoke', { orgId: o.id, userId: u.id }, 'Quitar acceso CRM') : button('access-grant', { orgId: o.id, userId: u.id }, 'Dar acceso CRM')}
${button('membership-remove', { orgId: o.id, userId: u.id }, 'Quitar de la organización')}</td></tr>`;
        })
        .join('');
      const plans = Object.keys(PLANS)
        .map((p) => button('set-plan', { orgId: o.id, plan: p }, p))
        .join(' ');
      return `<div class="card"><h2>${esc(o.name)} <span class="muted">${esc(o.id)} · ${esc(o.status)}</span></h2>
<p>CRM: <strong>${crm.enabled ? `habilitado (${esc(crm.plan)})` : 'no habilitado'}</strong> ·
${crm.enabled ? button('crm-disable', { orgId: o.id }, 'Deshabilitar CRM') : button('crm-enable', { orgId: o.id }, 'Habilitar CRM')}
${o.status === 'active' ? button('org-suspend', { orgId: o.id }, 'Suspender') : button('org-reactivate', { orgId: o.id }, 'Reactivar')}
${button('org-updated', { orgId: o.id }, 'Emitir organization.updated')}</p>
<p>Plan: ${plans}</p>
<table><tr><th>Usuario</th><th>Roles globales</th><th>CRM</th><th></th></tr>${members}</table>
<h3>Clientes de API</h3>
<table>${apiClients
        .ofOrg(o.id)
        .map(
          (c) =>
            `<tr><td>${esc(c.name)}</td><td><code>${esc(c.clientId)}</code></td><td>${c.revoked ? 'revocado' : 'activo'}</td><td>${c.revoked ? '' : button('api-client-revoke', { clientId: c.clientId }, 'Revocar')}</td></tr>`,
        )
        .join('')}</table>
<form method="post" action="/admin/actions/api-client-create"><input type="hidden" name="orgId" value="${esc(o.id)}"><input name="name" placeholder="Nombre" required> <button type="submit">Crear cliente de API</button></form></div>`;
    })
    .join('');
  const users = Object.values(store.users)
    .map(
      (
        u,
      ) => `<tr><td>${esc(u.name)} <span class="muted">${esc(u.id)}</span></td><td>${esc(u.status)}</td><td>
${u.status === 'active' ? button('user-deactivate', { userId: u.id }, 'Desactivar') : button('user-reactivate', { userId: u.id }, 'Reactivar')}
${button('revoke-sessions', { userId: u.id }, 'Revocar sesiones')}</td></tr>`,
    )
    .join('');
  const log = events.history
    .map(
      (h) =>
        `<tr><td><code>${esc(h.event.type)}</code></td><td>${esc(h.event.organizationId)} ${esc(h.event.userId ?? '')}</td><td>${esc(h.status)} (${h.attempts})</td><td class="muted">${esc(h.event.occurredAt)}</td></tr>`,
    )
    .join('');
  const shown = lastCreatedClient;
  lastCreatedClient = null;
  res.type('html').send(
    page(
      'Consola',
      `<h1>Consola de la plataforma simulada</h1>
<p class="muted">Issuer OIDC: <code>${esc(ISSUER)}</code> · Eventos hacia <code>${esc(events.url)}</code> · Tokens de clientes: <code>POST ${esc(ISSUER)}/integrations/token</code></p>
${shown ? `<div class="card"><strong>Cliente creado en ${esc(shown.orgId)}.</strong> Copiá el secreto: no se vuelve a mostrar.<br>client_id <code>${esc(shown.clientId)}</code><br>client_secret <code>${esc(shown.clientSecret)}</code></div>` : ''}
${orgs}<h2>Usuarios</h2><table>${users}</table>${whatsapp.html()}${ecosystem.html()}<h2>Eventos emitidos</h2><table>${log || '<tr><td class="muted">Sin eventos</td></tr>'}</table>`,
    ),
  );
});

app.get('/health', (_req, res) => res.json({ status: 'ok' }));

app.use(provider.callback());

app.listen(PORT, () => {
  console.log(`[dev-platform] OIDC ${ISSUER} · consola http://localhost:${PORT}/admin`);
});
