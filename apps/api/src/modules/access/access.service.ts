import { Inject, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  minScope,
  isReadPermission,
  PERMISSION_KEYS,
  PERMISSIONS,
  type PermissionKey,
  type PermissionScope,
} from '@crm/contracts';
import type { Clock } from '@crm/shared';
import { TtlCache } from '../../core/cache/ttl-cache';
import { CLOCK } from '../../core/clock/clock';
import { requestContext, type RequestContext } from '../../core/context/request-context';
import type { Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import {
  evaluatePermissions,
  isWithinScope,
  scopeWhere,
  type Evaluation,
  type Principal,
  type RecordAccess,
  type ScopeWhere,
} from './evaluate';

export interface AccessContext extends Principal {
  role: { id: string; key: string; name: unknown; isLocked: boolean } | null;
  permissions: Evaluation;
  /** Permisos sin considerar el plan: mide la autoridad para conceder permisos a otros. */
  authority: Evaluation;
}

/** Un cambio de rol, equipo o excepción se refleja como máximo en este plazo (criterio E1: ≤ 5 s). */
const CACHE_MS = 3_000;

/**
 * Única autoridad de autorización sobre datos del CRM (docs/arquitectura.md §9).
 * Los roles globales de la plataforma no intervienen (D37).
 */
@Injectable()
export class AccessService {
  private readonly cache = new TtlCache<AccessContext>(CACHE_MS);
  private readonly byRequest = new WeakMap<RequestContext, AccessContext>();

  constructor(
    private readonly tenantDb: TenantDb,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Contexto del miembro del request. Lo prepara AccessGuard. */
  current(): AccessContext {
    const ctx = this.byRequest.get(requestContext.require());
    if (!ctx) throw new Error('AccessContext no inicializado: la ruta no pasó por AccessGuard');
    return ctx;
  }

  /**
   * Ejecuta `fn` con permisos reducidos: cada permiso queda en el menor alcance entre el actual y
   * el límite (p. ej. ver acotado por exportar). Usa un contexto propio: el del request no cambia.
   */
  narrowed<T>(limits: Partial<Record<PermissionKey, PermissionScope>>, fn: () => T): T {
    const base = this.current();
    const permissions = { ...base.permissions };
    for (const [key, limit] of Object.entries(limits) as [PermissionKey, PermissionScope][]) {
      permissions[key] = { ...permissions[key], scope: minScope(permissions[key].scope, limit) };
    }
    const req = { ...requestContext.require() };
    return requestContext.run(req, () => {
      this.byRequest.set(req, { ...base, permissions });
      return fn();
    });
  }

  async prepare(): Promise<AccessContext> {
    const req = requestContext.require();
    const { organizationId, memberId } = req;
    if (!organizationId || !memberId) throw new AppError(ErrorCode.unauthenticated);
    const key = `${organizationId}:${memberId}`;
    let access = this.cache.get(key);
    if (!access) {
      access = await this.tenantDb.run((tx) => this.load(tx, memberId));
      this.cache.set(key, access);
    }
    this.byRequest.set(req, access);
    return access;
  }

  /** Tras confirmar un cambio de acceso: este proceso lo ve ya; los demás, al vencer su caché. */
  invalidate(): void {
    this.cache.clear();
  }

  /** Lee el contexto sin caché. Las mutaciones de acceso lo usan dentro de su transacción. */
  async load(tx: Tx, memberId: string): Promise<AccessContext> {
    const member = await tx.member.findFirst({
      where: { id: memberId },
      include: {
        role: { include: { permissions: true } },
        overrides: true,
        teams: { where: { team: { isActive: true } } },
      },
    });
    // E14: las cuentas técnicas de los clientes de API se evalúan igual que un miembro activo.
    if (!member || (member.status !== 'active' && member.status !== 'integration')) {
      throw new AppError(ErrorCode.crmAccessRequired);
    }
    const org = await tx.organizationRef.findFirstOrThrow({ select: { entitlements: true } });
    const supervised = member.teams.filter((t) => t.teamRole === 'supervisor').map((t) => t.teamId);
    const supervisedMembers = supervised.length
      ? await tx.teamMembership.findMany({
          where: { teamId: { in: supervised } },
          select: { memberId: true },
        })
      : [];
    const features = new Set((org.entitlements as { features?: string[] } | null)?.features ?? []);
    const input = {
      role: member.role && { isLocked: member.role.isLocked, grants: member.role.permissions },
      overrides: member.overrides,
      now: this.clock.now(),
    };
    return {
      memberId,
      role: member.role && {
        id: member.role.id,
        key: member.role.key,
        name: member.role.name,
        isLocked: member.role.isLocked,
      },
      teamIds: member.teams.map((t) => t.teamId),
      supervisedMemberIds: [...new Set(supervisedMembers.map((m) => m.memberId))],
      permissions: evaluatePermissions({ ...input, features }),
      authority: evaluatePermissions({ ...input, features: 'all' }),
    };
  }

  /**
   * E11: contexto con el que actúan las automatizaciones (docs/arquitectura.md §9, regla 9): permisos
   * de organización dentro del plan, a nombre de `memberId` (el creador de la regla o el responsable
   * del registro). Lo que la regla puede hacer se valida antes con los permisos de su creador.
   */
  async automation(tx: Tx, memberId: string): Promise<AccessContext> {
    const org = await tx.organizationRef.findFirstOrThrow({ select: { entitlements: true } });
    const features = new Set((org.entitlements as { features?: string[] } | null)?.features ?? []);
    const role = { isLocked: true, grants: [] };
    return {
      memberId,
      role: { id: 'automation', key: 'automation', name: 'automation', isLocked: true },
      teamIds: [],
      supervisedMemberIds: [],
      permissions: evaluatePermissions({ role, overrides: [], features, now: this.clock.now() }),
      authority: evaluatePermissions({
        role,
        overrides: [],
        features: 'all',
        now: this.clock.now(),
      }),
    };
  }

  /** Lanza si el miembro no puede ejercer el permiso (y, si se indica, sobre ese registro). */
  assert(ctx: AccessContext, permission: PermissionKey, record?: RecordAccess): void {
    if (!ctx.role) throw new AppError(ErrorCode.roleRequired);
    const { scope, limitedBy } = ctx.permissions[permission];
    const requires = PERMISSIONS[permission].requires as PermissionKey | undefined;
    if (scope === 'none') {
      throw new AppError(
        limitedBy.includes('plan') ? ErrorCode.featureNotAvailable : ErrorCode.forbidden,
      );
    }
    if (!record) return;
    if (PERMISSIONS[permission].kind === 'flag') {
      // Un permiso sin alcance propio no amplía lo que se puede ver o editar.
      if (requires) this.assert(ctx, requires, record);
      return;
    }
    if (isWithinScope(scope, ctx, record)) return;

    const isRead = isReadPermission(permission);
    if (record.shared && (isRead || (record.shared === 'edit' && permission.endsWith('.edit')))) {
      return;
    }
    // Si tampoco puede verlo, no se revela que el registro existe.
    const canSee =
      !isRead &&
      !!requires &&
      (!!record.shared || isWithinScope(ctx.permissions[requires].scope, ctx, record));
    throw new AppError(canSee ? ErrorCode.forbidden : ErrorCode.notFound);
  }

  /**
   * Filtro obligatorio de toda lectura de colecciones. Se combina dentro de `AND: [...]`, nunca con
   * spread, para que un filtro del usuario no pueda pisarlo.
   */
  predicate(ctx: AccessContext, permission: PermissionKey): ScopeWhere {
    if (!ctx.role) throw new AppError(ErrorCode.roleRequired);
    return scopeWhere(ctx.permissions[permission].scope, ctx);
  }

  /** El miembro tiene el permiso en algún alcance. */
  has(ctx: AccessContext, permission: PermissionKey): boolean {
    return ctx.permissions[permission].scope !== 'none';
  }

  /** Como `assert`, sin lanzar: para informar a la UI qué acciones ofrecer. */
  allows(ctx: AccessContext, permission: PermissionKey, record: RecordAccess): boolean {
    try {
      this.assert(ctx, permission, record);
      return true;
    } catch (error) {
      if (error instanceof AppError) return false;
      throw error;
    }
  }

  granted(ctx: AccessContext): Record<string, PermissionScope> {
    return Object.fromEntries(
      PERMISSION_KEYS.map((k) => [k, ctx.permissions[k].scope] as const).filter(
        ([, s]) => s !== 'none',
      ),
    );
  }
}
