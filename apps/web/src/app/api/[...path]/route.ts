import { randomUUID } from 'node:crypto';
import { ErrorCode, problemType } from '@crm/contracts';
import { NextResponse, type NextRequest } from 'next/server';
import { env } from '@/env';
import { callApi } from '@/lib/api';
import { CSRF_HEADER, SESSION_COOKIE } from '@/lib/cookies';
import { isValidCsrf, SAFE_METHODS } from '@/lib/csrf';
import { destroySession, loadSession } from '@/lib/session';

const FORWARD_REQUEST_HEADERS = ['content-type', 'accept', 'if-match', 'if-none-match'];
const FORWARD_RESPONSE_HEADERS = [
  'content-type',
  'etag',
  'x-request-id',
  'cache-control',
  'location',
];

function problem(status: number, code: ErrorCode, requestId: string) {
  return NextResponse.json(
    { type: problemType(code), title: code, status, code, requestId },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );
}

/** Proxy autenticado del navegador hacia la API del CRM: agrega el token y valida CSRF. */
async function proxy(request: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const requestId = randomUUID();
  const session = await loadSession(request.cookies.get(SESSION_COOKIE)?.value);
  if (!session) return problem(401, ErrorCode.unauthenticated, requestId);

  if (!SAFE_METHODS.has(request.method)) {
    const ok = isValidCsrf({
      expected: session.csrf,
      received: request.headers.get(CSRF_HEADER),
      origin: request.headers.get('origin'),
      baseUrl: env().WEB_BASE_URL,
    });
    if (!ok) return problem(403, ErrorCode.forbidden, requestId);
  }

  const { path } = await params;
  const headers: Record<string, string> = {};
  for (const h of FORWARD_REQUEST_HEADERS) {
    const v = request.headers.get(h);
    if (v) headers[h] = v;
  }

  // Las señales en tiempo real quedan abiertas hasta que el navegador se va.
  const isStream = path.join('/') === 'stream';
  const result = await callApi(
    session,
    `${path.map(encodeURIComponent).join('/')}${request.nextUrl.search}`,
    {
      method: request.method,
      body: SAFE_METHODS.has(request.method) ? null : await request.arrayBuffer(),
      headers,
      requestId,
      ...(isStream ? { signal: request.signal } : {}),
    },
  );
  if (!result) {
    await destroySession(session.id);
    return problem(401, ErrorCode.unauthenticated, requestId);
  }

  const out = new Headers();
  for (const h of FORWARD_RESPONSE_HEADERS) {
    const v = result.response.headers.get(h);
    if (v) out.set(h, v);
  }
  return new NextResponse(result.response.body, { status: result.response.status, headers: out });
}

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
