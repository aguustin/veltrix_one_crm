import { Inject, Injectable, Logger } from '@nestjs/common';
import { DomainEventType, ErrorCode } from '@crm/contracts';
import type { Member, MemberStatus } from '@crm/db';
import { isLocale, isValidTimeZone } from '@crm/i18n';
import { newId, type Clock } from '@crm/shared';
import { TtlCache } from '../../../core/cache/ttl-cache';
import { CLOCK } from '../../../core/clock/clock';
import { withActor } from '../../../core/context/request-context';
import type { Tx } from '../../../core/db/prisma.service';
import { TenantDb } from '../../../core/db/tenant-db';
import { AppError } from '../../../core/errors/app-error';
import { Outbox } from '../../../core/outbox/outbox';
import { AccessAdminService } from '../../access/access-admin.service';
import { AuditService, diff } from '../../audit/audit.service';
import {
  USER_DIRECTORY,
  type PlatformMember,
  type UserDirectory,
  type VerifiedIdentity,
} from '../ports';

export interface MemberSummary {
  id: string;
  status: MemberStatus;
}

export function deriveMemberStatus(member: PlatformMember | null): MemberStatus {
  if (!member || member.status === 'deactivated') return 'deactivated';
  return member.crmAccess ? 'active' : 'no_crm_access';
}

type MemberFields = Pick<
  Member,
  'displayName' | 'email' | 'avatarUrl' | 'locale' | 'timezone' | 'platformRoles' | 'status'
>;

function fieldsFrom(member: PlatformMember): Omit<MemberFields, 'status'> {
  return {
    displayName: member.displayName.slice(0, 300),
    email: member.email,
    avatarUrl: member.avatarUrl ?? null,
    locale: member.locale && isLocale(member.locale.slice(0, 2)) ? member.locale.slice(0, 2) : null,
    timezone: member.timezone && isValidTimeZone(member.timezone) ? member.timezone : null,
    platformRoles: member.platformRoles,
  };
}

const SEEN_INTERVAL_MS = 5 * 60_000;

/**
 * Espejo de miembros (C03): eventos de plataforma + reconciliación periódica + creación perezosa
 * en el primer ingreso. Un miembro nunca se elimina: conserva su historia.
 */
@Injectable()
export class MemberSyncService {
  private readonly logger = new Logger(MemberSyncService.name);
  /** Resolución caliente por request; 30 s acota el tiempo de efecto de una baja (≤ 60 s). */
  private readonly cache = new TtlCache<MemberSummary>(30_000);

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly outbox: Outbox,
    private readonly audit: AuditService,
    private readonly access: AccessAdminService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(USER_DIRECTORY) private readonly directory: UserDirectory,
  ) {}

  /** Miembro del usuario autenticado; lo crea desde el directorio si es su primer ingreso. */
  async resolveForLogin(
    organizationId: string,
    platformOrgId: string,
    identity: VerifiedIdentity,
  ): Promise<MemberSummary> {
    const key = `${organizationId}:${identity.subject}`;
    const cached = this.cache.get(key);
    if (cached) return cached;

    let member = await this.tenantDb.run(
      (tx) =>
        tx.member.findFirst({
          where: { platformUserId: identity.subject },
          select: { id: true, status: true },
        }),
      { organizationId },
    );
    if (!member) {
      const fromDirectory = await this.directory.getMember(platformOrgId, identity.subject);
      member = fromDirectory
        ? await this.applyInTx(organizationId, identity.subject, fromDirectory)
        : null;
      if (!member) throw new AppError(ErrorCode.crmAccessRequired);
    }
    if (member.status === 'active') await this.markSeen(organizationId, member.id);
    this.cache.set(key, member);
    return member;
  }

  /** Último acceso, con precisión de minutos: no se escribe en cada request. */
  private async markSeen(organizationId: string, id: string): Promise<void> {
    const now = this.clock.now();
    const recent = new Date(now.getTime() - SEEN_INTERVAL_MS);
    await this.tenantDb.run(
      (tx) =>
        tx.member.updateMany({
          where: { id, OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: recent } }] },
          data: { lastSeenAt: now },
        }),
      { organizationId },
    );
  }

  async syncMember(
    organizationId: string,
    platformOrgId: string,
    userId: string,
  ): Promise<MemberSummary | null> {
    const fromDirectory = await this.directory.getMember(platformOrgId, userId);
    const result = await this.applyInTx(organizationId, userId, fromDirectory);
    this.cache.delete(`${organizationId}:${userId}`);
    return result;
  }

  /** Reconciliación completa de una organización con el directorio. */
  async reconcile(
    organizationId: string,
    platformOrgId: string,
  ): Promise<{ synced: number; deactivated: number } | null> {
    const seen = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await this.directory.listMembers(platformOrgId, cursor);
      if (!page) {
        // Organización desconocida para el directorio: no se infiere ninguna baja.
        this.logger.warn(
          { organizationId, platformOrgId },
          'Reconciliación omitida: organización no encontrada',
        );
        return null;
      }
      for (const m of page.items) {
        seen.add(m.userId);
        await this.applyInTx(organizationId, m.userId, m);
        this.cache.delete(`${organizationId}:${m.userId}`);
      }
      cursor = page.nextCursor ?? undefined;
    } while (cursor);

    const stale = await this.tenantDb.run(
      (tx) =>
        tx.member.findMany({
          // Las cuentas técnicas de los clientes de API (E14) no vienen del directorio.
          where: {
            status: { notIn: ['deactivated', 'integration'] },
            platformUserId: { notIn: [...seen] },
          },
          select: { platformUserId: true },
        }),
      { organizationId },
    );
    for (const m of stale) {
      // Ausente en el listado: se confirma individualmente antes de desactivar.
      await this.syncMember(organizationId, platformOrgId, m.platformUserId);
    }
    this.logger.log(
      { organizationId, synced: seen.size, checked: stale.length },
      'Reconciliación de miembros',
    );
    return { synced: seen.size, deactivated: stale.length };
  }

  private applyInTx(
    organizationId: string,
    userId: string,
    fromDirectory: PlatformMember | null,
  ): Promise<MemberSummary | null> {
    return withActor('platform', () =>
      this.tenantDb.run((tx) => this.apply(tx, organizationId, userId, fromDirectory), {
        organizationId,
      }),
    );
  }

  private async apply(
    tx: Tx,
    organizationId: string,
    userId: string,
    fromDirectory: PlatformMember | null,
  ): Promise<MemberSummary | null> {
    const now = this.clock.now();
    const status = deriveMemberStatus(fromDirectory);
    const existing = await tx.member.findFirst({ where: { platformUserId: userId } });

    if (!existing) {
      if (!fromDirectory) return null; // nunca fue miembro en el CRM: nada que registrar
      const id = newId();
      const data = { ...fieldsFrom(fromDirectory), status };
      await tx.member.create({
        data: { id, organizationId, platformUserId: userId, ...data, syncedAt: now },
      });
      await this.audit.record(tx, {
        category: 'administration',
        action: 'member.created',
        entityType: 'member',
        entityId: id,
        changes: diff({}, data),
      });
      await this.outbox.record(tx, {
        eventType: DomainEventType.memberCreated,
        entityType: 'member',
        entityId: id,
        payload: { status },
      });
      await this.access.bootstrapMember(tx, { id, platformUserId: userId, status, roleId: null });
      return { id, status };
    }

    const next: Partial<MemberFields> = fromDirectory
      ? { ...fieldsFrom(fromDirectory), status }
      : { status };
    await this.access.bootstrapMember(tx, { ...existing, status });
    const changes = diff(existing as unknown as Record<string, unknown>, next);
    if (Object.keys(changes).length === 0) {
      await tx.member.update({ where: { id: existing.id }, data: { syncedAt: now } });
      return { id: existing.id, status: existing.status };
    }

    await tx.member.update({
      where: { id: existing.id },
      data: { ...next, syncedAt: now, version: { increment: 1 } },
    });
    const deactivated = existing.status !== 'deactivated' && status === 'deactivated';
    await this.audit.record(tx, {
      category: 'administration',
      action: deactivated ? 'member.deactivated' : 'member.updated',
      entityType: 'member',
      entityId: existing.id,
      changes,
    });
    await this.outbox.record(tx, {
      eventType: deactivated ? DomainEventType.memberDeactivated : DomainEventType.memberUpdated,
      entityType: 'member',
      entityId: existing.id,
      payload: { fields: Object.keys(changes) },
    });
    return { id: existing.id, status };
  }
}
