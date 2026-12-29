import { Inject, Injectable } from '@nestjs/common';
import {
  API_BURST_PER_MINUTE,
  ErrorCode,
  type ApiClientDto,
  type CreateApiClient,
  type IntegrationsStatus,
  type UpdateApiClient,
} from '@crm/contracts';
import { Prisma } from '@crm/db';
import { newId, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { ENV } from '../../core/config/config.module';
import type { Env } from '../../core/config/env';
import { currentOrganizationId, onCommit, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { AccessAdminService } from '../access/access-admin.service';
import { AccessService } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import {
  API_FEATURE,
  ApiClientAuth,
  dailyLimitOf,
  type OrgEntitlements,
  WEBHOOKS_FEATURE,
} from './api-client-auth';

/** Clientes de API por organización. */
const MAX_CLIENTS = 25;

const INCLUDE = {
  member: {
    select: {
      roleId: true,
      role: { select: { id: true, name: true } },
    },
  },
} as const;
type Row = Prisma.ApiClientGetPayload<{ include: typeof INCLUDE }>;

export async function orgEntitlements(tx: Tx): Promise<OrgEntitlements | null> {
  const org = await tx.organizationRef.findFirstOrThrow({ select: { entitlements: true } });
  return org.entitlements as OrgEntitlements | null;
}

/**
 * Registro de clientes de API (E14, D24). La credencial la emite la plataforma; acá se asocia su
 * `client_id` con una cuenta técnica del CRM, un rol y alcances. Sin el plan se pueden ver y
 * revocar, no crear ni ampliar (D40).
 */
@Injectable()
export class ApiClientsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: AccessService,
    private readonly accessAdmin: AccessAdminService,
    private readonly auth: ApiClientAuth,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {}

  status(): Promise<IntegrationsStatus> {
    return this.tenantDb.run(async (tx) => {
      const ent = await orgEntitlements(tx);
      return {
        api: ent?.features?.includes(API_FEATURE) ?? false,
        webhooks: ent?.features?.includes(WEBHOOKS_FEATURE) ?? false,
        tokenUrl: this.env.PUBLIC_API_TOKEN_URL ?? null,
        openapiUrl: '/api/v1/openapi.json',
        dailyLimit: dailyLimitOf(ent),
        burstPerMinute: API_BURST_PER_MINUTE,
      };
    });
  }

  async list(): Promise<{ items: ApiClientDto[] }> {
    const organizationId = currentOrganizationId();
    const usage = await this.auth.usageToday(organizationId);
    return this.tenantDb.run(async (tx) => {
      const limit = dailyLimitOf(await orgEntitlements(tx));
      const rows = await tx.apiClient.findMany({
        include: INCLUDE,
        orderBy: [{ status: 'asc' }, { name: 'asc' }, { id: 'asc' }],
      });
      const creators = await this.creators(tx, rows);
      return { items: rows.map((r) => this.toDto(r, creators, usage, limit)) };
    });
  }

  create(input: CreateApiClient): Promise<ApiClientDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      await this.assertPlan(tx);
      if ((await tx.apiClient.count({ where: { status: 'active' } })) >= MAX_CLIENTS) {
        throw new AppError(ErrorCode.conflict, 'too_many_clients');
      }
      if (await tx.apiClient.findFirst({ where: { clientId: input.clientId } })) {
        throw new AppError(ErrorCode.validationFailed, undefined, [
          { path: 'clientId', code: 'duplicate' },
        ]);
      }
      await this.accessAdmin.assignableRole(tx, ctx, input.roleId);
      const now = this.clock.now();
      const memberId = newId();
      const id = newId();
      // Cuenta técnica: no viene del directorio, no aparece en selectores ni recibe avisos.
      await tx.member.create({
        data: {
          id: memberId,
          organizationId: currentOrganizationId(),
          platformUserId: `client:${input.clientId}`,
          displayName: input.name,
          email: `${id}@integrations.invalid`,
          status: 'integration',
          roleId: input.roleId,
          syncedAt: now,
        },
      });
      await tx.apiClient.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          memberId,
          name: input.name,
          clientId: input.clientId,
          scopes: input.scopes,
          createdBy: ctx.memberId,
        },
      });
      await this.audit.record(tx, {
        category: 'administration',
        action: 'api_client.created',
        entityType: 'api_client',
        entityId: id,
        changes: {
          clientId: { from: null, to: input.clientId },
          roleId: { from: null, to: input.roleId },
          scopes: { from: null, to: input.scopes },
        },
      });
      return this.read(tx, id);
    });
  }

  update(id: string, { version, ...input }: UpdateApiClient): Promise<ApiClientDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const before = await this.find(tx, id);
      if (before.version !== version) throw new AppError(ErrorCode.versionConflict);
      if (before.status !== 'active') throw new AppError(ErrorCode.conflict, 'revoked');
      const widens =
        (input.scopes && input.scopes.some((s) => !before.scopes.includes(s))) ||
        (input.roleId && input.roleId !== before.member.roleId);
      if (widens) await this.assertPlan(tx);
      if (input.roleId && input.roleId !== before.member.roleId) {
        await this.accessAdmin.assignableRole(tx, ctx, input.roleId);
        await tx.member.update({ where: { id: before.memberId }, data: { roleId: input.roleId } });
      } else if (before.member.roleId) {
        // Quien edita tampoco puede mantener un rol más amplio que el suyo.
        await this.accessAdmin.assignableRole(tx, ctx, before.member.roleId);
      }
      if (input.name && input.name !== before.name) {
        await tx.member.update({
          where: { id: before.memberId },
          data: { displayName: input.name },
        });
      }
      await tx.apiClient.update({
        where: { id },
        data: {
          ...(input.name ? { name: input.name } : {}),
          ...(input.scopes ? { scopes: input.scopes } : {}),
          version: { increment: 1 },
        },
      });
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      if (input.name && input.name !== before.name)
        changes.name = { from: before.name, to: input.name };
      if (input.roleId && input.roleId !== before.member.roleId) {
        changes.roleId = { from: before.member.roleId, to: input.roleId };
      }
      if (input.scopes) changes.scopes = { from: before.scopes, to: input.scopes };
      await this.audit.record(tx, {
        category: 'administration',
        action: 'api_client.updated',
        entityType: 'api_client',
        entityId: id,
        changes: changes as Prisma.InputJsonObject,
      });
      this.afterChange(before.clientId);
      return this.read(tx, id);
    });
  }

  /** Deja de aceptar sus tokens y pausa sus webhooks. La cuenta técnica queda para la historia. */
  revoke(id: string): Promise<ApiClientDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const before = await this.find(tx, id);
      if (before.status === 'revoked') return this.read(tx, id);
      await tx.apiClient.update({
        where: { id },
        data: {
          status: 'revoked',
          revokedAt: this.clock.now(),
          revokedBy: ctx.memberId,
          version: { increment: 1 },
        },
      });
      await tx.webhookSubscription.updateMany({
        where: { apiClientId: id, status: 'active' },
        data: { status: 'paused', version: { increment: 1 } },
      });
      await this.audit.record(tx, {
        category: 'administration',
        action: 'api_client.revoked',
        entityType: 'api_client',
        entityId: id,
        changes: { status: { from: 'active', to: 'revoked' } },
      });
      this.afterChange(before.clientId);
      return this.read(tx, id);
    });
  }

  private afterChange(clientId: string): void {
    const organizationId = currentOrganizationId();
    onCommit(() => {
      this.auth.invalidate(organizationId, clientId);
      this.access.invalidate();
    });
  }

  private async assertPlan(tx: Tx): Promise<void> {
    const ent = await orgEntitlements(tx);
    if (!ent?.features?.includes(API_FEATURE)) {
      throw new AppError(ErrorCode.featureNotAvailable, API_FEATURE);
    }
  }

  private async find(tx: Tx, id: string): Promise<Row> {
    const row = await tx.apiClient.findFirst({ where: { id }, include: INCLUDE });
    if (!row) throw new AppError(ErrorCode.notFound);
    return row;
  }

  private async read(tx: Tx, id: string): Promise<ApiClientDto> {
    const row = await this.find(tx, id);
    const usage = await this.auth.usageToday(currentOrganizationId());
    const limit = dailyLimitOf(await orgEntitlements(tx));
    return this.toDto(row, await this.creators(tx, [row]), usage, limit);
  }

  private async creators(tx: Tx, rows: Row[]) {
    const ids = [...new Set(rows.map((r) => r.createdBy))];
    const members = await tx.member.findMany({
      where: { id: { in: ids } },
      select: { id: true, displayName: true, avatarUrl: true, status: true },
    });
    return new Map(members.map((m) => [m.id, m]));
  }

  private toDto(
    r: Row,
    creators: Map<
      string,
      { id: string; displayName: string; avatarUrl: string | null; status: string }
    >,
    usage: number,
    dailyLimit: number | null,
  ): ApiClientDto {
    const c = creators.get(r.createdBy);
    return {
      id: r.id,
      name: r.name,
      clientId: r.clientId,
      memberId: r.memberId,
      role: r.member.role
        ? { id: r.member.role.id, name: r.member.role.name as { es: string; en?: string } }
        : null,
      scopes: r.scopes,
      status: r.status === 'revoked' ? 'revoked' : 'active',
      lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
      createdBy: c
        ? { id: c.id, name: c.displayName, avatarUrl: c.avatarUrl, isActive: c.status === 'active' }
        : null,
      revokedAt: r.revokedAt?.toISOString() ?? null,
      usage: { today: usage, dailyLimit },
      version: r.version,
    };
  }
}
