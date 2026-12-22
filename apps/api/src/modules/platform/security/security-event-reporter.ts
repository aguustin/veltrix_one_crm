import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { Clock } from '@crm/shared';
import { CLOCK } from '../../../core/clock/clock';
import { requestContext } from '../../../core/context/request-context';
import { SecurityEvents } from '../../../core/security/security-events';
import { SECURITY_EVENT_GATEWAY, type SecurityEventGateway } from '../ports';

/**
 * Envía a la plataforma (C07) los eventos de seguridad propios del CRM. El contrato todavía no
 * existe: el adaptador de desarrollo sólo los registra. Nunca interrumpe la operación que lo origina.
 */
@Injectable()
export class SecurityEventReporter implements OnModuleInit {
  private readonly logger = new Logger(SecurityEventReporter.name);

  constructor(
    @Inject(SECURITY_EVENT_GATEWAY) private readonly gateway: SecurityEventGateway,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly events: SecurityEvents,
  ) {}

  onModuleInit(): void {
    this.events.register((type, data) => this.report(type, data));
  }

  private async report(type: string, data: Record<string, unknown>): Promise<void> {
    const ctx = requestContext.get();
    if (!ctx?.platformOrgId) return;
    await this.gateway
      .report({
        type,
        platformOrgId: ctx.platformOrgId,
        userId: ctx.platformUserId,
        occurredAt: this.clock.now(),
        data,
      })
      .catch((error: unknown) =>
        this.logger.warn({ err: error, type }, 'No se pudo reportar el evento de seguridad'),
      );
  }
}
