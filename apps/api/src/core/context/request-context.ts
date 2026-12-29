import { AsyncLocalStorage } from 'node:async_hooks';
import type { ActorType } from '@crm/contracts';

/**
 * Contexto del request (o del job). Es un objeto mutable: el middleware lo crea y el guard de
 * autenticación lo completa con la organización y el miembro.
 */
export interface RequestContext {
  requestId: string;
  organizationId?: string;
  platformOrgId?: string;
  memberId?: string;
  platformUserId?: string;
  actorType: ActorType;
  actorId?: string;
  ip?: string;
  userAgent?: string;
  /**
   * E11: lo hace una regla de automatización. Los eventos que produce llevan la profundidad, para
   * cortar las cadenas de reglas que se disparan entre sí.
   */
  automation?: { ruleId: string; depth: number };
  /** E14 (D24): el pedido lo hace un cliente de API, con estos alcances. */
  apiClient?: { id: string; scopes: readonly string[] };
}

const storage = new AsyncLocalStorage<RequestContext>();

export const requestContext = {
  run<T>(ctx: RequestContext, fn: () => T): T {
    return storage.run(ctx, fn);
  },
  get(): RequestContext | undefined {
    return storage.getStore();
  },
  require(): RequestContext {
    const ctx = storage.getStore();
    if (!ctx) throw new Error('No hay contexto de request activo');
    return ctx;
  },
};

/**
 * Ejecuta `fn` con otro actor (p. ej. la plataforma al aprovisionar), conservando el requestId.
 * No modifica el contexto del request en curso.
 */
export function withActor<T>(actorType: ActorType, fn: () => T, actorId?: string): T {
  const parent = requestContext.get();
  return requestContext.run(
    {
      requestId: parent?.requestId ?? 'system',
      ip: parent?.ip,
      userAgent: parent?.userAgent,
      actorType,
      actorId,
    },
    fn,
  );
}
