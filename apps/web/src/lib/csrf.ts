import { timingSafeEqual } from 'node:crypto';

/** Compara el token CSRF recibido con el de la sesión y exige mismo origen. */
export function isValidCsrf(options: {
  expected: string;
  received: string | null;
  origin: string | null;
  baseUrl: string;
}): boolean {
  const { expected, received, origin, baseUrl } = options;
  if (origin && origin !== new URL(baseUrl).origin) return false;
  if (!received) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(received);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
