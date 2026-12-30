import { Injectable, Logger } from '@nestjs/common';
import type { PlatformEventEnvelope, PlatformEventType } from '@crm/contracts';
import { SystemDb } from '../../../core/db/system-db';
import { MemberSyncService } from '../members/member-sync.service';
import { OrganizationSyncService } from '../tenancy/organization-sync.service';
import { TenantResolver } from '../tenancy/tenant-resolver';

const ORGANIZATION_EVENTS: ReadonlySet<string> = new Set<PlatformEventType>([
  'product.enabled',
  'product.disabled',
  'organization.updated',
  'organization.suspended',
  'organization.reactivated',
  'organization.deleted',
  'entitlements.changed',
]);

const MEMBER_EVENTS: ReadonlySet<string> = new Set<PlatformEventType>([
  'membership.added',
  'membership.updated',
  'membership.removed',
  'user.updated',
  'user.deactivated',
  'product_access.granted',
  'product_access.revoked',
]);

export type ReceiveResult = 'processed' | 'ignored';

/** Manejador de eventos de otros módulos (E17: identidad global, políticas, Desk). */
export type PlatformEventHandler = (
  event: PlatformEventEnvelope,
  organizationId: string,
) => Promise<ReceiveResult>;

/**
 * PlatformEventReceiver (C08). No confía en `data`: vuelve a leer el estado actual del directorio,
 * de modo que el resultado no depende del orden ni de duplicados.
 */
@Injectable()
export class PlatformEventReceiver {
  private readonly logger = new Logger(PlatformEventReceiver.name);

  private readonly handlers = new Map<string, PlatformEventHandler>();

  constructor(
    private readonly systemDb: SystemDb,
    private readonly organizations: OrganizationSyncService,
    private readonly members: MemberSyncService,
    private readonly tenants: TenantResolver,
  ) {}

  /** Registra el manejador de un tipo de evento (lo usa el módulo que lo conoce). */
  on(type: PlatformEventType, handler: PlatformEventHandler): void {
    this.handlers.set(type, handler);
  }

  async handle(event: PlatformEventEnvelope): Promise<ReceiveResult> {
    if (event.product && event.product !== 'crm' && event.type.startsWith('product'))
      return 'ignored';

    if (ORGANIZATION_EVENTS.has(event.type)) {
      await this.organizations.sync(event.organizationId);
      this.tenants.invalidate(event.organizationId);
      return 'processed';
    }

    if (MEMBER_EVENTS.has(event.type)) {
      if (!event.userId) return 'ignored';
      const org = await this.systemDb.resolveOrganization(event.organizationId);
      if (!org) return 'ignored'; // organización sin CRM: el miembro se crea al aprovisionar
      await this.members.syncMember(org.id, event.organizationId, event.userId);
      return 'processed';
    }

    const handler = this.handlers.get(event.type);
    if (handler) {
      const org = await this.systemDb.resolveOrganization(event.organizationId);
      if (!org) return 'ignored';
      return handler(event, org.id);
    }

    this.logger.debug({ type: event.type }, 'Evento de plataforma no manejado');
    return 'ignored';
  }
}
