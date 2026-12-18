import { Inject, Injectable, Logger } from '@nestjs/common';
import { DomainEventType } from '@crm/contracts';
import { Prisma, type OrganizationStatus } from '@crm/db';
import { isValidTimeZone, resolveLocale } from '@crm/i18n';
import { newId, type Clock } from '@crm/shared';
import { CLOCK } from '../../../core/clock/clock';
import { ENV } from '../../../core/config/config.module';
import type { Env } from '../../../core/config/env';
import { withActor } from '../../../core/context/request-context';
import type { Tx } from '../../../core/db/prisma.service';
import { SystemDb } from '../../../core/db/system-db';
import { TenantDb } from '../../../core/db/tenant-db';
import { Outbox } from '../../../core/outbox/outbox';
import { AccessAdminService } from '../../access/access-admin.service';
import { AuditService, diff } from '../../audit/audit.service';
import {
  ENTITLEMENT_SERVICE,
  ORGANIZATION_DIRECTORY,
  USER_DIRECTORY,
  type EntitlementService,
  type Entitlements,
  type OrganizationDirectory,
  type PlatformOrganization,
  type UserDirectory,
} from '../ports';
import { ensureLeadStatuses } from '../../leads/lead-status-defaults';
import { ensureProposalTemplates } from '../../proposals/proposal-settings.service';
import { ensurePipeline } from '../../sales/pipeline-defaults';

export interface OrganizationRefSummary {
  id: string;
  status: OrganizationStatus;
}

export function deriveStatus(org: PlatformOrganization, ent: Entitlements): OrganizationStatus {
  if (org.status === 'deleted') return 'deleted';
  if (org.status === 'suspended') return 'suspended';
  return ent.enabled ? 'active' : 'product_disabled';
}

/**
 * Sincroniza el espejo `OrganizationRef` con la plataforma (C02, C04) y aprovisiona el tenant
 * funcional al habilitarse el CRM (§4.2). Vuelve a consultar el estado actual en cada llamada:
 * tolera eventos duplicados y desordenados. Idempotente.
 */
@Injectable()
export class OrganizationSyncService {
  private readonly logger = new Logger(OrganizationSyncService.name);

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly systemDb: SystemDb,
    private readonly outbox: Outbox,
    private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ORGANIZATION_DIRECTORY) private readonly organizations: OrganizationDirectory,
    @Inject(ENTITLEMENT_SERVICE) private readonly entitlements: EntitlementService,
    @Inject(USER_DIRECTORY) private readonly users: UserDirectory,
    private readonly access: AccessAdminService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async sync(platformOrgId: string): Promise<OrganizationRefSummary | null> {
    const [org, ent] = await Promise.all([
      this.organizations.getOrganization(platformOrgId),
      this.entitlements.getEntitlements(platformOrgId),
    ]);
    const existing = await this.systemDb.resolveOrganization(platformOrgId);
    if (!org) {
      // La plataforma no la conoce: no se crea espejo ni se borra nada sin un evento explícito.
      return existing;
    }
    const status = deriveStatus(org, ent);
    // Sin CRM habilitado no se crea el espejo: el CRM no guarda organizaciones ajenas.
    if (!existing && status !== 'active') return null;

    // Propietarios al momento de habilitar: serán los administradores iniciales del CRM (D38).
    const owners = existing ? [] : await this.listOwners(platformOrgId);
    try {
      return await this.apply(existing?.id ?? newId(), org, ent, status, owners);
    } catch (err) {
      // Dos aprovisionamientos simultáneos: el segundo choca con la clave única y reintenta.
      if (
        !existing &&
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        const winner = await this.systemDb.resolveOrganization(platformOrgId);
        if (winner) return this.apply(winner.id, org, ent, status);
      }
      throw err;
    }
  }

  private async listOwners(platformOrgId: string): Promise<string[]> {
    const owners: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.users.listMembers(platformOrgId, cursor);
      for (const m of page?.items ?? []) {
        if (m.platformRoles.some((r) => this.env.PLATFORM_OWNER_ROLES.includes(r))) {
          owners.push(m.userId);
        }
      }
      cursor = page?.nextCursor ?? undefined;
    } while (cursor);
    return owners;
  }

  private apply(
    id: string,
    org: PlatformOrganization,
    ent: Entitlements,
    status: OrganizationStatus,
    owners: string[] = [],
  ): Promise<OrganizationRefSummary> {
    return withActor('platform', () =>
      this.tenantDb.run(
        async (tx) => {
          const now = this.clock.now();
          const entitlements = {
            plan: ent.plan,
            features: ent.features,
            limits: ent.limits,
          } as Prisma.InputJsonObject;
          const before = await tx.organizationRef.findFirst({ where: { id } });

          if (!before) {
            await tx.organizationRef.create({
              data: {
                id,
                platformOrgId: org.id,
                name: org.name,
                status,
                entitlements,
                entitlementsSyncedAt: now,
                syncedAt: now,
              },
            });
          } else {
            await tx.organizationRef.update({
              where: { id },
              data: {
                name: org.name,
                status,
                entitlements,
                entitlementsSyncedAt: now,
                syncedAt: now,
              },
            });
            const changes = diff(
              { name: before.name, status: before.status },
              { name: org.name, status },
            );
            if (Object.keys(changes).length > 0) {
              await this.audit.record(tx, {
                category: 'administration',
                action: 'organization.synced',
                entityType: 'organization',
                entityId: id,
                changes,
              });
            }
            if (before.status !== status) {
              await this.outbox.record(tx, {
                eventType: DomainEventType.organizationStatusChanged,
                entityType: 'organization',
                entityId: id,
                payload: { from: before.status, to: status },
              });
            }
          }

          if (status === 'active' && !before?.provisionedAt) {
            await this.provision(tx, id, org, owners);
          }
          return { id, status };
        },
        { organizationId: id },
      ),
    );
  }

  /**
   * Aprovisionamiento del tenant funcional: configuración base, plantillas de roles y lista de
   * administradores iniciales (D38). Pipeline y listas por defecto se agregan en E5.
   */
  private async provision(
    tx: Tx,
    id: string,
    org: PlatformOrganization,
    owners: string[],
  ): Promise<void> {
    const timezone = org.timezone && isValidTimeZone(org.timezone) ? org.timezone : 'UTC';
    await tx.orgSettings.upsert({
      where: { organizationId: id },
      create: {
        organizationId: id,
        defaultLocale: resolveLocale(org.locale),
        timezone,
        bootstrapAdminIds: owners,
      },
      update: {},
    });
    await this.access.ensureTemplates(tx);
    await ensureLeadStatuses(tx);
    await ensurePipeline(tx);
    await ensureProposalTemplates(tx);
    await tx.organizationRef.update({ where: { id }, data: { provisionedAt: this.clock.now() } });
    await this.audit.record(tx, {
      category: 'administration',
      action: 'organization.provisioned',
      entityType: 'organization',
      entityId: id,
      context: { platformOrgId: org.id },
    });
    await this.outbox.record(tx, {
      eventType: DomainEventType.organizationProvisioned,
      entityType: 'organization',
      entityId: id,
      payload: { platformOrgId: org.id },
    });
    this.logger.log({ organizationId: id, platformOrgId: org.id }, 'Organización aprovisionada');
  }
}
