import { Inject, Injectable } from '@nestjs/common';
import { API_BURST_PER_MINUTE, ErrorCode } from '@crm/contracts';
import type { FastifyReply } from 'fastify';
import type { Redis } from 'ioredis';
import { TtlCache } from '../../core/cache/ttl-cache';
import type { Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { requestContext } from '../../core/context/request-context';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { REDIS } from '../../core/redis/redis.module';

/** Funcionalidades y límite de la plataforma (C04) que gobiernan la API pública. */
export const API_FEATURE = 'crm.api';
export const WEBHOOKS_FEATURE = 'crm.webhooks';
export const API_DAILY_LIMIT = 'crm.api_requests_day';

interface ClientEntry {
  id: string;
  memberId: string;
  scopes: string[];
  active: boolean;
  api: boolean;
  dailyLimit: number | null;
}

export interface OrgEntitlements {
  features?: string[];
  limits?: Record<string, number>;
}

export const dailyLimitOf = (ent: OrgEntitlements | null): number | null => {
  const v = ent?.limits?.[API_DAILY_LIMIT];
  return typeof v === 'number' && v >= 0 ? v : null;
};

/**
 * Autenticación de los clientes de API (E14, D24). El token ya lo validó el verificador OIDC: acá se
 * resuelve el cliente registrado en la organización, se controla el plan y se aplican los límites
 * (cuota diaria por organización y ráfaga por cliente, decidido el 2026-12-28).
 */
@Injectable()
export class ApiClientAuth {
  /** Revocar o cambiar un cliente tarda hasta 30 s en verse en otros procesos. */
  private readonly cache = new TtlCache<ClientEntry | null>(30_000);

  constructor(
    private readonly tenantDb: TenantDb,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async authenticate(
    organizationId: string,
    platformOrgId: string,
    clientId: string,
    reply?: FastifyReply,
  ): Promise<void> {
    const client = await this.resolve(organizationId, clientId);
    if (!client?.active) {
      throw new AppError(ErrorCode.crmAccessRequired, 'API client not registered in the CRM');
    }
    if (!client.api) throw new AppError(ErrorCode.featureNotAvailable, API_FEATURE);
    await this.limit(organizationId, client, reply);

    const ctx = requestContext.require();
    ctx.organizationId = organizationId;
    ctx.platformOrgId = platformOrgId;
    ctx.memberId = client.memberId;
    ctx.platformUserId = `client:${clientId}`;
    ctx.actorType = 'api';
    ctx.actorId = client.memberId;
    ctx.apiClient = { id: client.id, scopes: client.scopes };
    await this.markUsed(organizationId, client.id);
  }

  /** Tras cambiar o revocar un cliente en este proceso. */
  invalidate(organizationId: string, clientId: string): void {
    this.cache.delete(`${organizationId}:${clientId}`);
  }

  /** Pedidos de hoy (UTC) de la organización. */
  async usageToday(organizationId: string): Promise<number> {
    return Number((await this.redis.get(this.dayKey(organizationId))) ?? 0);
  }

  private async resolve(organizationId: string, clientId: string): Promise<ClientEntry | null> {
    const key = `${organizationId}:${clientId}`;
    const cached = this.cache.get(key);
    if (cached !== undefined) return cached;
    const entry = await this.tenantDb.run(
      async (tx) => {
        const row = await tx.apiClient.findFirst({
          where: { clientId },
          select: { id: true, memberId: true, scopes: true, status: true },
        });
        if (!row) return null;
        const org = await tx.organizationRef.findFirstOrThrow({ select: { entitlements: true } });
        const ent = org.entitlements as OrgEntitlements | null;
        return {
          id: row.id,
          memberId: row.memberId,
          scopes: row.scopes,
          active: row.status === 'active',
          api: ent?.features?.includes(API_FEATURE) ?? false,
          dailyLimit: dailyLimitOf(ent),
        };
      },
      { organizationId },
    );
    this.cache.set(key, entry);
    return entry;
  }

  private dayKey(organizationId: string, now = this.clock.now()): string {
    return `crm:api:day:${organizationId}:${now.toISOString().slice(0, 10)}`;
  }

  private async limit(
    organizationId: string,
    client: ClientEntry,
    reply: FastifyReply | undefined,
  ): Promise<void> {
    const now = this.clock.now();
    const minute = Math.floor(now.getTime() / 60_000);
    const burstKey = `crm:api:min:${client.id}:${minute}`;
    const dayKey = this.dayKey(organizationId, now);
    const res = (await this.redis
      .multi()
      .incr(burstKey)
      .expire(burstKey, 90)
      .incr(dayKey)
      .expire(dayKey, 26 * 3600)
      .exec()) as [unknown, number][] | null;
    const burst = Number(res?.[0]?.[1] ?? 0);
    const day = Number(res?.[2]?.[1] ?? 0);

    const minuteReset = 60 - Math.floor((now.getTime() % 60_000) / 1000);
    const dayEnd = new Date(now);
    dayEnd.setUTCHours(24, 0, 0, 0);
    const dayReset = Math.ceil((dayEnd.getTime() - now.getTime()) / 1000);
    const overDay = client.dailyLimit !== null && day > client.dailyLimit;
    const overBurst = burst > API_BURST_PER_MINUTE;
    // Encabezados de límite (draft-ietf-httpapi-ratelimit-headers): el más cercano a agotarse.
    const dayLeft = client.dailyLimit === null ? Infinity : client.dailyLimit - day;
    const useDay = dayLeft < API_BURST_PER_MINUTE - burst;
    reply?.header('RateLimit-Limit', String(useDay ? client.dailyLimit : API_BURST_PER_MINUTE));
    reply?.header(
      'RateLimit-Remaining',
      String(Math.max(0, useDay ? dayLeft : API_BURST_PER_MINUTE - burst)),
    );
    reply?.header('RateLimit-Reset', String(useDay ? dayReset : minuteReset));
    if (overDay || overBurst) {
      reply?.header('Retry-After', String(overDay ? dayReset : minuteReset));
      throw new AppError(
        ErrorCode.rateLimited,
        overDay ? `Daily quota exceeded (${API_DAILY_LIMIT})` : 'Too many requests per minute',
      );
    }
  }

  /** Último uso con precisión de un minuto: no se escribe en cada pedido. */
  private async markUsed(organizationId: string, id: string): Promise<void> {
    const fresh = await this.redis.set(`crm:api:seen:${id}`, '1', 'EX', 60, 'NX');
    if (fresh !== 'OK') return;
    await this.tenantDb.run(
      (tx) => tx.apiClient.update({ where: { id }, data: { lastUsedAt: this.clock.now() } }),
      { organizationId },
    );
  }
}
