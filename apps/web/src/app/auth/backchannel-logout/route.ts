import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { NextResponse, type NextRequest } from 'next/server';
import { env } from '@/env';
import { oidcConfig } from '@/lib/oidc';
import { destroySessionsFor } from '@/lib/session';

const BACKCHANNEL_EVENT = 'http://schemas.openid.net/event/backchannel-logout';
let jwks: JWTVerifyGetKey | undefined;

/**
 * OIDC Back-Channel Logout (C06): la plataforma revoca una sesión y el BFF elimina las sesiones
 * locales asociadas de inmediato (objetivo ≤ 60 s).
 */
export async function POST(request: NextRequest) {
  const noStore = { 'cache-control': 'no-store' };
  const form = await request.formData().catch(() => null);
  const token = form?.get('logout_token');
  if (typeof token !== 'string')
    return NextResponse.json({ error: 'invalid_request' }, { status: 400, headers: noStore });

  try {
    const config = await oidcConfig();
    const metadata = config.serverMetadata();
    if (!metadata.jwks_uri) throw new Error('jwks_uri ausente');
    jwks ??= createRemoteJWKSet(new URL(metadata.jwks_uri));
    const { payload } = await jwtVerify(token, jwks, {
      issuer: metadata.issuer,
      audience: env().OIDC_CLIENT_ID,
      maxTokenAge: '5m',
    });
    const events = payload.events as Record<string, unknown> | undefined;
    if (!events || !(BACKCHANNEL_EVENT in events) || 'nonce' in payload)
      throw new Error('logout_token inválido');
    const sid = typeof payload.sid === 'string' ? payload.sid : undefined;
    const sub = typeof payload.sub === 'string' ? payload.sub : undefined;
    if (!sid && !sub) throw new Error('logout_token sin sid ni sub');
    await destroySessionsFor({ sid, sub });
    return new NextResponse(null, { status: 200, headers: noStore });
  } catch {
    return NextResponse.json({ error: 'invalid_request' }, { status: 400, headers: noStore });
  }
}
