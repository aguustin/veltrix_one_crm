import 'server-only';
import { randomUUID } from 'node:crypto';
import { cache } from 'react';
import type { MeResponse, MyPermissions, ProblemDetails } from '@crm/contracts';
import { env } from '@/env';
import { currentSession, ensureFresh, type Session } from './session';

export type ApiResult<T> =
  { ok: true; data: T } | { ok: false; status: number; problem: ProblemDetails | null };

/** Llama a la API interna del CRM con el token de la sesión (refrescando si hace falta). */
export async function callApi(
  session: Session,
  path: string,
  init: {
    method?: string;
    body?: BodyInit | null;
    headers?: Record<string, string>;
    requestId?: string;
    /** Reemplaza al límite de 15 s: para conexiones que quedan abiertas. */
    signal?: AbortSignal;
  } = {},
): Promise<{ response: Response; session: Session } | null> {
  const fresh = await ensureFresh(session);
  if (!fresh) return null;
  const response = await fetch(`${env().API_INTERNAL_URL}/api/v1/${path.replace(/^\//, '')}`, {
    method: init.method ?? 'GET',
    body: init.body ?? null,
    headers: {
      ...init.headers,
      authorization: `Bearer ${fresh.accessToken}`,
      'x-request-id': init.requestId ?? randomUUID(),
    },
    cache: 'no-store',
    signal: init.signal ?? AbortSignal.timeout(15_000),
  });
  return { response, session: fresh };
}

async function readJson<T>(session: Session | null, path: string): Promise<ApiResult<T> | null> {
  if (!session) return null;
  const result = await callApi(session, path);
  if (!result) return null;
  const { response } = result;
  if (response.ok) return { ok: true, data: (await response.json()) as T };
  const problem = response.headers.get('content-type')?.includes('json')
    ? ((await response.json()) as ProblemDetails)
    : null;
  return { ok: false, status: response.status, problem };
}

/** Usuario actual. Memorizado por request (layout, i18n y páginas comparten una sola llamada). */
export const getMe = cache(async (): Promise<ApiResult<MeResponse> | null> => {
  try {
    return await readJson<MeResponse>(await currentSession(), 'me');
  } catch {
    return { ok: false, status: 503, problem: null };
  }
});

/** Rol y permisos concedidos. Sólo deciden qué se muestra: la API autoriza cada operación. */
export const getAccess = cache(async (): Promise<ApiResult<MyPermissions> | null> => {
  try {
    return await readJson<MyPermissions>(await currentSession(), 'me/permissions');
  } catch {
    return { ok: false, status: 503, problem: null };
  }
});
