// Inicio de sesión sin navegador contra la plataforma simulada (Authorization Code + PKCE).
// Uso: node scripts/login.mjs <userId> <orgId>  → imprime JSON con access_token, refresh_token, id_token.
// Sólo para pruebas locales y de humo: el BFF real (apps/web) hace este flujo con el navegador.
import { createHash, randomBytes } from 'node:crypto';

const [userId = 'usr_ana', orgId = 'org_acme'] = process.argv.slice(2);

export async function login(user, org, options = {}) {
  const issuer = options.issuer ?? process.env.OIDC_ISSUER ?? 'http://localhost:4000';
  const clientId = options.clientId ?? process.env.OIDC_CLIENT_ID ?? 'veltrix-crm-web';
  const clientSecret =
    options.clientSecret ?? process.env.OIDC_CLIENT_SECRET ?? 'dev-crm-web-secret';
  const redirectUri = `${options.webBaseUrl ?? process.env.WEB_BASE_URL ?? 'http://localhost:3000'}/auth/callback`;
  const jar = new Map();
  const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const step = async (url, init = {}) => {
    const res = await fetch(url, {
      ...init,
      redirect: 'manual',
      headers: { ...init.headers, cookie: cookieHeader() },
    });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      jar.set(pair.slice(0, i), pair.slice(i + 1));
    }
    return res;
  };

  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const auth = new URL('/auth', issuer);
  auth.search = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    scope: 'openid profile email offline_access crm.api',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: randomBytes(8).toString('hex'),
  }).toString();

  let res = await step(auth);
  const interaction = new URL(res.headers.get('location'), issuer);
  const uid = interaction.pathname.split('/').pop();
  res = await step(new URL(`/interaction/${uid}/login`, issuer), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ userId: user, orgId: org }),
  });
  let location = res.headers.get('location');
  while (location && !location.startsWith(redirectUri)) {
    res = await step(new URL(location, issuer));
    location = res.headers.get('location');
  }
  if (!location) throw new Error(`Login falló: HTTP ${res.status} ${await res.text()}`);
  const code = new URL(location).searchParams.get('code');

  const tokenRes = await fetch(new URL('/token', issuer), {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    }),
  });
  const tokens = await tokenRes.json();
  if (!tokenRes.ok) throw new Error(`Token: ${JSON.stringify(tokens)}`);
  return tokens;
}

if (process.argv[1]?.endsWith('login.mjs')) {
  login(userId, orgId).then(
    (t) => console.log(JSON.stringify(t)),
    (err) => {
      console.error(err.message);
      process.exit(1);
    },
  );
}
