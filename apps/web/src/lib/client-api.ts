import type { ProblemDetails } from '@crm/contracts';

/** Error de la API con su código estable (ver ErrorCode en los contratos). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly problem: ProblemDetails | null,
  ) {
    super(code);
    this.name = 'ApiError';
  }
}

export function csrfToken(): string {
  return (
    document.cookie
      .split('; ')
      .find((c) => c.startsWith('crm_csrf='))
      ?.slice('crm_csrf='.length) ?? ''
  );
}

/** Llama a la API desde el navegador, a través del proxy del BFF. */
export async function api<T = void>(
  path: string,
  init: { method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; body?: unknown } = {},
): Promise<T> {
  const { method = 'GET', body } = init;
  // Sin conexión sólo se lee lo guardado en el dispositivo (D17): ningún cambio se intenta.
  if (method !== 'GET' && typeof navigator !== 'undefined' && !navigator.onLine)
    throw new ApiError(0, 'offline', null);
  const response = await fetch(`/api/${path}`, {
    method,
    headers: {
      ...(method === 'GET' ? {} : { 'x-csrf-token': csrfToken() }),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => {
    throw new ApiError(0, 'network', null);
  });
  if (response.ok) return (response.status === 204 ? undefined : await response.json()) as T;

  if (response.status === 401) {
    const returnTo = `${window.location.pathname}${window.location.search}`;
    window.location.assign(`/auth/login?returnTo=${encodeURIComponent(returnTo)}`);
  }
  const problem = (await response.json().catch(() => null)) as ProblemDetails | null;
  throw new ApiError(response.status, problem?.code ?? 'internal_error', problem);
}

/** Cierre de sesión: POST con CSRF, nunca un enlace. */
export function logout(): void {
  const form = document.createElement('form');
  form.method = 'post';
  form.action = '/auth/logout';
  const input = document.createElement('input');
  input.type = 'hidden';
  input.name = 'csrf';
  input.value = csrfToken();
  form.append(input);
  document.body.append(form);
  form.submit();
}
