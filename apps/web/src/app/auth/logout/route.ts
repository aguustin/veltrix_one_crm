import { NextResponse, type NextRequest } from 'next/server';
import { env } from '@/env';
import { CSRF_COOKIE, cookieOptions, SESSION_COOKIE, SIGNED_OUT_COOKIE } from '@/lib/cookies';
import { isValidCsrf } from '@/lib/csrf';
import { client, oidcConfig } from '@/lib/oidc';
import { destroySession, loadSession } from '@/lib/session';

/** Cierre de sesión iniciado por el CRM (POST con CSRF) → end_session de la plataforma. */
export async function POST(request: NextRequest) {
  const base = env().WEB_BASE_URL;
  const session = await loadSession(request.cookies.get(SESSION_COOKIE)?.value);
  const form = await request.formData().catch(() => null);
  const received = (form?.get('csrf') as string | null) ?? request.headers.get('x-csrf-token');

  if (
    session &&
    !isValidCsrf({
      expected: session.csrf,
      received,
      origin: request.headers.get('origin'),
      baseUrl: base,
    })
  ) {
    return new NextResponse(null, { status: 403 });
  }

  let target = new URL('/', base);
  if (session) {
    await destroySession(session.id);
    try {
      target = client.buildEndSessionUrl(await oidcConfig(), {
        post_logout_redirect_uri: `${base}/`,
        ...(session.idToken ? { id_token_hint: session.idToken } : {}),
      });
    } catch {
      // Sin end_session disponible: la sesión local ya está cerrada.
    }
  }

  const response = NextResponse.redirect(target, 303);
  response.cookies.delete(SESSION_COOKIE);
  response.cookies.delete(CSRF_COOKIE);
  response.cookies.set(SIGNED_OUT_COOKIE, '1', cookieOptions(120));
  return response;
}
