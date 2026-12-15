import { Logger } from '@nestjs/common';
import { ErrorCode } from '@crm/contracts';
import { AppError } from '../../../../core/errors/app-error';
import type {
  CrmSecurityEvent,
  EntitlementService,
  Entitlements,
  OrganizationDirectory,
  Page,
  PlatformMember,
  PlatformOrganization,
  PlatformRoleReader,
  SecurityEventGateway,
  UserDirectory,
} from '../../ports';

export interface DevPlatformOptions {
  baseUrl: string;
  apiKey: string;
  timeoutMs?: number;
}

/**
 * Adaptador `Dev*` contra `tools/dev-platform`. Las rutas y formas son las CONCEPTUALES de
 * docs/integracion-plataforma.md (C02–C05). La autenticación servicio a servicio real será
 * Client Credentials (C01); el simulador usa una API key.
 */
export class DevPlatformClient
  implements
    OrganizationDirectory,
    UserDirectory,
    EntitlementService,
    PlatformRoleReader,
    SecurityEventGateway
{
  private readonly logger = new Logger('DevPlatform');

  constructor(private readonly options: DevPlatformOptions) {}

  getOrganization(platformOrgId: string): Promise<PlatformOrganization | null> {
    return this.get(`/organizations/${encodeURIComponent(platformOrgId)}`, true);
  }

  async getEntitlements(platformOrgId: string): Promise<Entitlements> {
    const res = await this.get<Entitlements>(
      `/organizations/${encodeURIComponent(platformOrgId)}/entitlements?product=crm`,
      true,
    );
    return res ?? { enabled: false, plan: null, features: [], limits: {} };
  }

  listMembers(platformOrgId: string, cursor?: string): Promise<Page<PlatformMember> | null> {
    const qs = new URLSearchParams({ product: 'crm', ...(cursor ? { cursor } : {}) });
    return this.get<Page<PlatformMember>>(
      `/organizations/${encodeURIComponent(platformOrgId)}/members?${qs.toString()}`,
      true,
    );
  }

  getMember(platformOrgId: string, userId: string): Promise<PlatformMember | null> {
    return this.get(
      `/organizations/${encodeURIComponent(platformOrgId)}/members/${encodeURIComponent(userId)}?product=crm`,
      true,
    );
  }

  async getGlobalRoles(platformOrgId: string, userId: string): Promise<string[]> {
    return (await this.getMember(platformOrgId, userId))?.platformRoles ?? [];
  }

  async report(event: CrmSecurityEvent): Promise<void> {
    // El simulador no correlaciona eventos de seguridad (C07): se registran localmente.
    this.logger.log({ securityEvent: event }, 'Evento de seguridad reportado (simulado)');
  }

  private async get<T>(path: string, nullOn404 = false): Promise<T | null> {
    let res: Response;
    try {
      res = await fetch(`${this.options.baseUrl.replace(/\/$/, '')}${path}`, {
        headers: { 'x-api-key': this.options.apiKey, accept: 'application/json' },
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 5_000),
      });
    } catch (err) {
      this.logger.warn({ err, path }, 'dev-platform no responde');
      throw new AppError(ErrorCode.platformUnavailable);
    }
    if (res.status === 404 && nullOn404) return null;
    if (!res.ok) {
      this.logger.warn({ status: res.status, path }, 'dev-platform respondió con error');
      throw new AppError(ErrorCode.platformUnavailable);
    }
    return (await res.json()) as T;
  }
}
