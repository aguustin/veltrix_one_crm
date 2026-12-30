import { Logger } from '@nestjs/common';
import { ErrorCode } from '@crm/contracts';
import { AppError } from '../../../../core/errors/app-error';
import {
  type GlobalIdentityService,
  type PolicyDecision,
  type ProductGateway,
  type SharingPolicyService,
  type SubjectCandidatePort,
  type SubjectKindPort,
  SubjectLinkConflict,
} from '../../ports';

export interface DevEcosystemOptions {
  baseUrl: string;
  apiKey: string;
  timeoutMs?: number;
}

/**
 * Adaptador `Dev*` de E17 contra `tools/dev-platform` (rutas `/ecosystem`). Imita la identidad
 * global (DP15), el registro de políticas (DP18) y Commerce, Desk y Projects. Las rutas y formas
 * son CONCEPTUALES: ninguno de esos contratos existe. La autorización entre productos será C09; el
 * simulador usa la API key de dev-platform.
 */
export class DevEcosystemClient
  implements GlobalIdentityService, SharingPolicyService, ProductGateway
{
  readonly enabled = true;
  private readonly logger = new Logger('DevEcosystem');

  constructor(private readonly options: DevEcosystemOptions) {}

  async search(org: string, kind: SubjectKindPort, query: string): Promise<SubjectCandidatePort[]> {
    const qs = new URLSearchParams({ kind, q: query, product: 'crm' });
    const res = await this.call<{ items: SubjectCandidatePort[] }>(
      'GET',
      `${this.org(org)}/subjects?${qs}`,
    );
    return res?.items ?? [];
  }

  async create(org: string, kind: SubjectKindPort): Promise<string> {
    const res = await this.call<{ subjectId: string }>('POST', `${this.org(org)}/subjects`, {
      kind,
    });
    if (!res) throw new AppError(ErrorCode.ecosystemUnavailable);
    return res.subjectId;
  }

  async link(
    org: string,
    link: { subjectId: string; localEntityId: string; method: 'manual' | 'created_from' },
  ): Promise<void> {
    await this.call('POST', `${this.org(org)}/subjects/${enc(link.subjectId)}/links`, {
      product: 'crm',
      entityType: 'party',
      localEntityId: link.localEntityId,
      method: link.method,
    });
  }

  async unlink(org: string, link: { subjectId: string; localEntityId: string }): Promise<void> {
    await this.call(
      'DELETE',
      `${this.org(org)}/subjects/${enc(link.subjectId)}/links/crm/${enc(link.localEntityId)}`,
    );
  }

  resolve(org: string, subjectId: string) {
    return this.call<{ subjectId: string; kind: SubjectKindPort }>(
      'GET',
      `${this.org(org)}/subjects/${enc(subjectId)}`,
    );
  }

  async decide(request: {
    platformOrgId: string;
    source: string;
    target: string;
    purpose: string;
  }): Promise<PolicyDecision> {
    const qs = new URLSearchParams({
      source: request.source,
      target: request.target,
      purpose: request.purpose,
    });
    const res = await this.call<PolicyDecision>(
      'GET',
      `${this.org(request.platformOrgId)}/policies/decision?${qs}`,
    );
    return res ?? { allowed: false, reason: 'no_policy' };
  }

  deskSupport(org: string, subjectId: string) {
    return this.call<Awaited<ReturnType<ProductGateway['deskSupport']>>>(
      'GET',
      `/products/desk${this.org(org)}/subjects/${enc(subjectId)}/support?for=crm`,
    );
  }

  commercePurchases(org: string, subjectId: string) {
    return this.call<Awaited<ReturnType<ProductGateway['commercePurchases']>>>(
      'GET',
      `/products/commerce${this.org(org)}/subjects/${enc(subjectId)}/purchases?for=crm`,
    );
  }

  async commerceHandoff(org: string, payload: Parameters<ProductGateway['commerceHandoff']>[1]) {
    const res = await this.call<{ orderId: string; number: string }>(
      'POST',
      `/products/commerce${this.org(org)}/handoffs`,
      payload,
    );
    if (!res) throw new AppError(ErrorCode.ecosystemUnavailable);
    return res;
  }

  async projectsHandoff(org: string, payload: Parameters<ProductGateway['projectsHandoff']>[1]) {
    const res = await this.call<{ projectId: string; name: string }>(
      'POST',
      `/products/projects${this.org(org)}/projects`,
      payload,
    );
    if (!res) throw new AppError(ErrorCode.ecosystemUnavailable);
    return res;
  }

  private org(platformOrgId: string): string {
    return `/organizations/${enc(platformOrgId)}`;
  }

  /** 404 → null; 403 (política) → null; 409 → SubjectLinkConflict; resto → no disponible. */
  private async call<T>(method: string, path: string, body?: unknown): Promise<T | null> {
    let res: Response;
    try {
      res = await fetch(`${this.options.baseUrl.replace(/\/$/, '')}${path}`, {
        method,
        headers: {
          'x-api-key': this.options.apiKey,
          accept: 'application/json',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 5_000),
      });
    } catch (err) {
      this.logger.warn({ err, path }, 'dev-platform (ecosistema) no responde');
      throw new AppError(ErrorCode.ecosystemUnavailable);
    }
    if (res.status === 404 || res.status === 403) return null;
    if (res.status === 409) throw new SubjectLinkConflict(path);
    if (!res.ok) {
      this.logger.warn(
        { status: res.status, path },
        'dev-platform (ecosistema) respondió con error',
      );
      throw new AppError(ErrorCode.ecosystemUnavailable);
    }
    if (res.status === 204) return null;
    return (await res.json()) as T;
  }
}

const enc = encodeURIComponent;
