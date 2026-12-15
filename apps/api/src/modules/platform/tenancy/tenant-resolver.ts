import { Injectable } from '@nestjs/common';
import { ErrorCode } from '@crm/contracts';
import { TtlCache } from '../../../core/cache/ttl-cache';
import { AppError } from '../../../core/errors/app-error';
import { SystemDb } from '../../../core/db/system-db';
import { OrganizationSyncService, type OrganizationRefSummary } from './organization-sync.service';

const STATUS_ERROR = {
  suspended: ErrorCode.organizationSuspended,
  product_disabled: ErrorCode.productNotEnabled,
  deleted: ErrorCode.organizationUnavailable,
} as const;

/**
 * Resuelve la organización activa del token a la organización interna. Si no existe todavía,
 * la sincroniza con la plataforma (aprovisionamiento perezoso, §4.1).
 * Caché corta (30 s): un cambio de estado se aplica a más tardar en ese plazo.
 */
@Injectable()
export class TenantResolver {
  private readonly cache = new TtlCache<OrganizationRefSummary>(30_000);

  constructor(
    private readonly systemDb: SystemDb,
    private readonly sync: OrganizationSyncService,
  ) {}

  async resolveActive(platformOrgId: string): Promise<OrganizationRefSummary> {
    let org =
      this.cache.get(platformOrgId) ?? (await this.systemDb.resolveOrganization(platformOrgId));
    if (!org) org = await this.sync.sync(platformOrgId);
    if (!org) throw new AppError(ErrorCode.productNotEnabled);

    if (org.status !== 'active') {
      this.cache.delete(platformOrgId);
      throw new AppError(STATUS_ERROR[org.status]);
    }
    this.cache.set(platformOrgId, org);
    return org;
  }

  invalidate(platformOrgId: string): void {
    this.cache.delete(platformOrgId);
  }
}
