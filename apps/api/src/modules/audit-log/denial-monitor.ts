import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { SecurityAlerts } from '@crm/contracts';
import type { Redis } from 'ioredis';
import { requestContext } from '../../core/context/request-context';
import { TenantDb } from '../../core/db/tenant-db';
import { DenialHub, type Denial } from '../../core/errors/denials';
import { REDIS } from '../../core/redis/redis.module';
import { SecurityEvents } from '../../core/security/security-events';
import { AuditService, type AuditedAction } from '../audit/audit.service';
import { Notifier } from '../notifications/notifier';
import { securityAlertsOf } from '../settings/settings.service';

type Kind = keyof SecurityAlerts;

/** Hechos que cuentan para cada umbral. Las bajas: cualquier acción `*.deleted` / `*_deleted`. */
const EXPORT_ACTIONS = new Set(['export.created', 'report.exported']);
const isDeletion = (action: string) => /[._]deleted$/.test(action);

/** Acción de auditoría del evento y tipo hacia la plataforma (C07). */
const EVENT: Record<Kind, { action: string; platform: string }> = {
  denials: { action: 'access.denied_repeatedly', platform: 'crm.access_denied_repeatedly' },
  exports: { action: 'security.exports_repeated', platform: 'crm.exports_repeated' },
  deletions: { action: 'security.deletions_repeated', platform: 'crm.deletions_repeated' },
};
/** Los umbrales se releen a lo sumo una vez por minuto. */
const SETTINGS_TTL_MS = 60_000;

/**
 * Actividad sospechosa (M17, E13): denegaciones, exportaciones o eliminaciones reiteradas de una
 * misma persona dentro de una ventana. Al llegar al umbral (configurable por la organización) se
 * registra una vez por ventana en la auditoría (categoría seguridad), se informa a la plataforma y
 * se avisa a quienes pueden ver la auditoría.
 */
@Injectable()
export class DenialMonitor implements OnModuleInit {
  private readonly logger = new Logger(DenialMonitor.name);
  private readonly thresholds = new Map<string, { at: number; value: SecurityAlerts }>();

  constructor(
    private readonly hub: DenialHub,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly security: SecurityEvents,
    private readonly notifier: Notifier,
  ) {}

  onModuleInit(): void {
    this.hub.register((d) => this.record(d));
    this.audit.watch((a) => {
      this.watch(a).catch((error: unknown) =>
        this.logger.warn({ err: error }, 'No se pudo evaluar la actividad'),
      );
    });
  }

  async record(d: Denial): Promise<void> {
    await this.count('denials', d.organizationId, d.memberId, {
      lastRequest: `${d.method} ${d.path}`,
    });
  }

  private async watch(a: AuditedAction): Promise<void> {
    const kind: Kind | null = EXPORT_ACTIONS.has(a.action)
      ? 'exports'
      : isDeletion(a.action)
        ? 'deletions'
        : null;
    if (kind) await this.count(kind, a.organizationId, a.memberId, {});
  }

  private async count(
    kind: Kind,
    organizationId: string,
    memberId: string,
    extra: Record<string, string>,
  ): Promise<void> {
    const { count: threshold, minutes } = (await this.settings(organizationId))[kind];
    const key = `crm:sec:${kind}:${organizationId}:${memberId}`;
    const count = await this.redis.incr(key);
    if (count === 1) await this.redis.expire(key, minutes * 60);
    if (count !== threshold) return;
    const context = { count, windowMinutes: minutes, ...extra };
    await requestContext.run(
      { requestId: `security:${kind}:${memberId}`, actorType: 'system', organizationId },
      () =>
        this.tenantDb.run(
          async (tx) => {
            await this.audit.record(tx, {
              category: 'security',
              action: EVENT[kind].action,
              entityType: 'member',
              entityId: memberId,
              context,
            });
            // Quienes ven la auditoría; el notificador comprueba el permiso de cada uno.
            const admins = await tx.member.findMany({
              where: { status: 'active', roleId: { not: null }, id: { not: memberId } },
              select: { id: true },
            });
            const window = Math.floor(Date.now() / (minutes * 60_000));
            for (const { id } of admins) {
              await this.notifier.notify(tx, {
                type: 'security_alert',
                titleKey: `security_${kind}`,
                recipientId: id,
                params: { memberId, times: count, minutes },
                dedupeKey: `security:${kind}:${memberId}:${window}`,
              });
            }
          },
          { organizationId },
        ),
    );
    await this.security.report(EVENT[kind].platform, context);
  }

  private async settings(organizationId: string): Promise<SecurityAlerts> {
    const cached = this.thresholds.get(organizationId);
    if (cached && Date.now() - cached.at < SETTINGS_TTL_MS) return cached.value;
    const value = await this.tenantDb.run(
      async (tx) => securityAlertsOf(await tx.orgSettings.findFirstOrThrow()),
      { organizationId },
    );
    this.thresholds.set(organizationId, { at: Date.now(), value });
    return value;
  }
}
