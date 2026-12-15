import 'server-only';
import { randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { env } from '@/env';
import { SESSION_COOKIE } from './cookies';
import { client, oidcConfig } from './oidc';
import { redis } from './redis';

/**
 * Sesión del BFF. El navegador sólo guarda un id opaco (cookie HttpOnly); los tokens de la
 * plataforma viven en Redis y nunca llegan al cliente.
 */
export interface Session {
  id: string;
  subject: string;
  /** `sid` del id_token: permite cerrar la sesión ante un back-channel logout (C06). */
  oidcSid?: string;
  accessToken: string;
  refreshToken?: string;
  idToken?: string;
  /** Epoch en segundos. */
  accessTokenExpiresAt: number;
  csrf: string;
  createdAt: number;
}

const key = (id: string) => `bff:session:${id}`;
const sidKey = (sid: string) => `bff:sid:${sid}`;
const subKey = (sub: string) => `bff:sub:${sub}`;
const lockKey = (id: string) => `bff:lock:refresh:${id}`;

const REFRESH_SKEW_SECONDS = 30;
const now = () => Math.floor(Date.now() / 1000);

export function newSecret(): string {
  return randomBytes(32).toString('base64url');
}

export async function createSession(
  data: Omit<Session, 'id' | 'csrf' | 'createdAt'>,
): Promise<Session> {
  const session: Session = { ...data, id: newSecret(), csrf: newSecret(), createdAt: now() };
  const ttl = env().SESSION_TTL_SECONDS;
  const multi = redis().multi().set(key(session.id), JSON.stringify(session), 'EX', ttl);
  if (session.oidcSid)
    multi.sadd(sidKey(session.oidcSid), session.id).expire(sidKey(session.oidcSid), ttl);
  multi.sadd(subKey(session.subject), session.id).expire(subKey(session.subject), ttl);
  await multi.exec();
  return session;
}

export async function loadSession(id: string | undefined): Promise<Session | null> {
  if (!id) return null;
  const raw = await redis().get(key(id));
  return raw ? (JSON.parse(raw) as Session) : null;
}

async function saveSession(session: Session): Promise<void> {
  // Conserva el vencimiento absoluto de la sesión (no se extiende al refrescar).
  await redis().set(key(session.id), JSON.stringify(session), 'KEEPTTL');
}

export async function destroySession(id: string): Promise<void> {
  const session = await loadSession(id);
  const multi = redis().multi().del(key(id));
  if (session?.oidcSid) multi.srem(sidKey(session.oidcSid), id);
  if (session) multi.srem(subKey(session.subject), id);
  await multi.exec();
}

/** Back-channel logout: cierra todas las sesiones del `sid` (o del `sub` si no hay sid). */
export async function destroySessionsFor({
  sid,
  sub,
}: {
  sid?: string;
  sub?: string;
}): Promise<number> {
  const ids = sid
    ? await redis().smembers(sidKey(sid))
    : sub
      ? await redis().smembers(subKey(sub))
      : [];
  await Promise.all(ids.map(destroySession));
  if (sid) await redis().del(sidKey(sid));
  return ids.length;
}

/** Sesión del request actual (Server Components y Route Handlers). */
export async function currentSession(): Promise<Session | null> {
  const store = await cookies();
  return loadSession(store.get(SESSION_COOKIE)?.value);
}

/**
 * Devuelve una sesión con access token vigente, refrescándolo si vence pronto. Un lock en Redis
 * evita refrescos concurrentes (el refresh token rota y sólo puede usarse una vez).
 * Devuelve null si la sesión ya no es válida.
 */
export async function ensureFresh(session: Session): Promise<Session | null> {
  if (session.accessTokenExpiresAt - now() > REFRESH_SKEW_SECONDS) return session;
  if (!session.refreshToken) return null;

  const acquired = await redis().set(lockKey(session.id), '1', 'PX', 10_000, 'NX');
  if (!acquired) {
    // Otro request está refrescando: esperar el resultado.
    for (let i = 0; i < 25; i++) {
      await new Promise((r) => setTimeout(r, 200));
      const reloaded = await loadSession(session.id);
      if (!reloaded) return null;
      if (reloaded.accessTokenExpiresAt - now() > REFRESH_SKEW_SECONDS) return reloaded;
    }
    return null;
  }

  try {
    const tokens = await client.refreshTokenGrant(await oidcConfig(), session.refreshToken);
    const updated: Session = {
      ...session,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token ?? session.refreshToken,
      idToken: tokens.id_token ?? session.idToken,
      accessTokenExpiresAt: now() + (tokens.expiresIn() ?? 300),
    };
    await saveSession(updated);
    return updated;
  } catch (err) {
    if (err instanceof client.ResponseBodyError && err.error === 'invalid_grant') {
      await destroySession(session.id);
      return null;
    }
    throw err;
  } finally {
    await redis().del(lockKey(session.id));
  }
}
