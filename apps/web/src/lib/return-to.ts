/**
 * Valida el destino posterior al login: sólo rutas relativas del propio sitio.
 * Evita redirecciones abiertas (`//evil.test`, `https://…`, `/\\evil`).
 */
export function safeReturnTo(value: string | null | undefined, fallback = '/home'): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\'))
    return fallback;
  if (value.startsWith('/auth/') || value.startsWith('/api/')) return fallback;
  try {
    const url = new URL(value, 'http://local.invalid');
    if (url.origin !== 'http://local.invalid') return fallback;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}
