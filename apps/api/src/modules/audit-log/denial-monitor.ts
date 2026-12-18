import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { TenantDb } from '../../core/db/tenant-db';
import { DenialHub, type Denial } from '../../core/errors/denials';
import { REDIS } from '../../core/redis/redis.module';
import { AuditService } from '../audit/audit.service';
import { SecurityEventReporter } from '../platform/security/security-event-reporter';

/** Denegaciones de un mismo miembro que forman un evento de seguridad, y su ventana. */
export const DENIAL_THRESHOLD = 10;
export const DENIAL_WINDOW_SECONDS = 600;

/**
 * Evento de seguridad propio del CRM: denegaciones reiteradas (M17). Se registra una vez por
 * ventana, en la auditoría (categoría seguridad) y hacia la plataforma (C07).
 */
@Injectable()
export class DenialMonitor implements OnModuleInit {
  constructor(
    private readonly hub: DenialHub,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly security: SecurityEventReporter,
  ) {}

  onModuleInit(): void {
    this.hub.register((d) => this.record(d));
  }

  async record(d: Denial): Promise<void> {
    const key = `crm:denied:${d.organizationId}:${d.memberId}`;
    const count = await this.redis.incr(key);
    if (count === 1) await this.redis.expire(key, DENIAL_WINDOW_SECONDS);
    if (count !== DENIAL_THRESHOLD) return;
    const context = {
      count,
      windowMinutes: DENIAL_WINDOW_SECONDS / 60,
      lastRequest: `${d.method} ${d.path}`,
    };
    await this.tenantDb.run(
      (tx) =>
        this.audit.record(tx, {
          category: 'security',
          action: 'access.denied_repeatedly',
          entityType: 'member',
          entityId: d.memberId,
          context,
        }),
      { organizationId: d.organizationId },
    );
    await this.security.report('crm.access_denied_repeatedly', context);
  }
}
