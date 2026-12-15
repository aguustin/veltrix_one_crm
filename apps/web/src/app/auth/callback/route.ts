import { NextResponse, type NextRequest } from 'next/server';
import { env } from '@/env';
import { CSRF_COOKIE, cookieOptions, LOGIN_STATE_COOKIE, SESSION_COOKIE } from '@/lib/cookies';
import { client, oidcConfig } from '@/lib/oidc';
import { redis } from '@/lib/redis';
import { createSession } from '@/lib/session';

interface PendingLogin {
  codeVerifier: string;
  nonce: string;
  returnTo: string;
}

export async function GET(request: NextRequest) {
  const base = env().WEB_BASE_URL;
  const state = request.nextUrl.searchParams.get('state');
  const cookieState = request.cookies.get(LOGIN_STATE_COOKIE)?.value;
  const fail = () => NextResponse.redirect(new URL('/?error=login', base));

  if (!state || state !== cookieState) return fail();
  const raw = await redis().getdel(`bff:login:${state}`);
  if (!raw) return fail();
  const pending = JSON.parse(raw) as PendingLogin;

  let tokens: Awaited<ReturnType<typeof client.authorizationCodeGrant>>;
  try {
    // La URL pública (no la interna del servidor) es la registrada como redirect_uri.
    const current = new URL(`${request.nextUrl.pathname}${request.nextUrl.search}`, base);
    tokens = await client.authorizationCodeGrant(await oidcConfig(), current, {
      pkceCodeVerifier: pending.codeVerifier,
      expectedState: state,
      expectedNonce: pending.nonce,
    });
  } catch (err) {
    // Sólo nombre y código: nunca el cuerpo de la respuesta (puede contener tokens).
    const { name, code } = err as { name?: string; code?: string };
    // eslint-disable-next-line no-console -- log del servidor del BFF
    console.error('[bff] callback OIDC rechazado', { name, code });
    return fail();
  }

  const claims = tokens.claims();
  if (!claims?.sub) return fail();
  const session = await createSession({
    subject: claims.sub,
    oidcSid: typeof claims.sid === 'string' ? claims.sid : undefined,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    idToken: tokens.id_token,
    accessTokenExpiresAt: Math.floor(Date.now() / 1000) + (tokens.expiresIn() ?? 300),
  });

  const ttl = env().SESSION_TTL_SECONDS;
  const response = NextResponse.redirect(new URL(pending.returnTo, base));
  response.cookies.set(SESSION_COOKIE, session.id, cookieOptions(ttl));
  response.cookies.set(CSRF_COOKIE, session.csrf, cookieOptions(ttl, false));
  response.cookies.delete(LOGIN_STATE_COOKIE);
  return response;
}
