import { Inject, Injectable } from '@nestjs/common';
import {
  DEFAULT_HEALTH_RULES,
  DomainEventType,
  HealthRulesSchema,
  type HealthDto,
  type HealthReason,
  type HealthRules,
  type HealthStatus,
  type SetHealth,
} from '@crm/contracts';
import type { Prisma } from '@crm/db';
import { localDate, newId, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { Outbox } from '../../core/outbox/outbox';
import { AuditService } from '../audit/audit.service';
import { CustomersService } from '../customers/customers.service';
import { PartyAccess } from '../customers/party-access';
import { invalid } from '../customers/party-writer';
import { LookupsService } from '../customization/lookups.service';
import { addDays, addMonths, day, isLive } from './service-terms';

const DAY_MS = 24 * 60 * 60 * 1000;

interface StoredReason {
  auto: HealthStatus | null;
  reasons: HealthReason[];
  manual: { status: HealthStatus; reason: string; by: string | null; at: string } | null;
}

const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/**
 * Salud de los clientes (D04) y regla `cliente` / `ex cliente`. Se recalcula a diario y en la
 * transacción de cada cambio de servicios o renovaciones; las interacciones y los cierres la
 * recalculan por eventos. La explicación se guarda con el resultado.
 */
@Injectable()
export class HealthService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly parties: PartyAccess,
    private readonly customers: CustomersService,
    private readonly lookups: LookupsService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async rules(tx: Tx): Promise<{ rules: HealthRules; version: number }> {
    const row = await tx.healthRuleSet.findFirst();
    if (!row) return { rules: DEFAULT_HEALTH_RULES, version: 1 };
    const parsed = HealthRulesSchema.safeParse({
      ...DEFAULT_HEALTH_RULES,
      ...(row.rules as object),
    });
    return { rules: parsed.success ? parsed.data : DEFAULT_HEALTH_RULES, version: row.version };
  }

  async today(tx: Tx): Promise<string> {
    const { timezone } = await tx.orgSettings.findFirstOrThrow({ select: { timezone: true } });
    return localDate(this.clock.now(), timezone);
  }

  /** Recalcula estado de relación y salud de los clientes indicados. */
  async recompute(tx: Tx, partyIds: Iterable<string>): Promise<void> {
    const ids = [...new Set(partyIds)];
    if (ids.length === 0) return;
    const { rules } = await this.rules(tx);
    const today = await this.today(tx);
    const now = this.clock.now();

    const services = await tx.contractedService.findMany({
      where: { partyId: { in: ids }, deletedAt: null },
      select: { id: true, partyId: true, name: true, status: true, currentTermId: true },
    });
    const terms = new Map(
      (
        await tx.serviceTerm.findMany({
          where: { id: { in: services.map((s) => s.currentTermId).filter(Boolean) as string[] } },
          select: { id: true, endDate: true },
        })
      ).map((t) => [t.id, t.endDate ? day(t.endDate) : null]),
    );
    const overdueBefore = addDays(today, -rules.overdueRenewalGraceDays);
    const overdue = await tx.renewal.findMany({
      where: {
        status: 'upcoming',
        dueDate: { lt: new Date(`${overdueBefore}T00:00:00Z`) },
        contractedServiceId: { in: services.map((s) => s.id) },
      },
      orderBy: { dueDate: 'asc' },
      select: { contractedServiceId: true, dueDate: true },
    });
    const wonSince = new Date(`${addMonths(today, -rules.activeWonMonths)}T00:00:00Z`);
    const wins = await tx.opportunity.groupBy({
      by: ['partyId'],
      where: { partyId: { in: ids }, status: 'won', deletedAt: null, closedAt: { gte: wonSince } },
      _max: { closedAt: true },
    });
    const lastWin = new Map(wins.map((w) => [w.partyId, w._max.closedAt]));

    for (const id of ids) {
      await tx.$queryRaw`SELECT id FROM party WHERE id = ${id}::uuid FOR UPDATE`;
      const party = await tx.party.findFirst({ where: { id, deletedAt: null } });
      if (!party) continue;
      const own = services.filter((s) => s.partyId === id);
      const live = own.filter((s) =>
        isLive(s.status, terms.get(s.currentTermId ?? '') ?? null, today),
      );
      const won = lastWin.get(id) ?? null;

      // Regla de estado: ex cliente cuando tuvo servicios, ya no le queda ninguno vigente y no
      // ganó ventas en el plazo; vuelve a cliente con un servicio vigente o una venta ganada.
      let status = party.relationshipStatus;
      if (status === 'customer' && own.length > 0 && live.length === 0 && !won) {
        if (await this.customers.setStatusBySystem(tx, id, 'former_customer', 'no_live_services')) {
          status = 'former_customer';
        }
      } else if (status === 'former_customer' && (live.length > 0 || won)) {
        if (await this.customers.setStatusBySystem(tx, id, 'customer', 'live_service_or_win')) {
          status = 'customer';
        }
      }

      const stored = (party.healthReason as StoredReason | null) ?? null;
      let next: StoredReason | null = null;
      if (status === 'customer') {
        const atRisk: HealthReason[] = [];
        const first = overdue.find((r) => own.some((s) => s.id === r.contractedServiceId));
        if (first) {
          const service = own.find((s) => s.id === first.contractedServiceId);
          atRisk.push({
            code: 'renewal_overdue',
            days: daysBetween(day(first.dueDate), today),
            serviceId: first.contractedServiceId,
            serviceName: service?.name ?? '',
          });
        }
        if (live.length > 0) {
          const last = party.lastInteractionAt;
          const days = last ? Math.floor((now.getTime() - last.getTime()) / DAY_MS) : null;
          if (days === null || days >= rules.atRiskNoInteractionDays) {
            atRisk.push({ code: 'no_interaction', days });
          }
        }
        const active: HealthReason[] = [];
        if (live.length > 0) active.push({ code: 'live_services', count: live.length });
        if (won) active.push({ code: 'recent_win', closedOn: localDate(won, 'UTC') });
        const auto: HealthStatus =
          atRisk.length > 0 ? 'at_risk' : active.length > 0 ? 'active' : 'inactive';
        next = {
          auto,
          reasons:
            auto === 'at_risk'
              ? atRisk
              : auto === 'active'
                ? active
                : [{ code: 'nothing_recent', months: rules.activeWonMonths }],
          manual: party.healthIsManual ? (stored?.manual ?? null) : null,
        };
      }
      const effective: HealthStatus | null = next ? (next.manual?.status ?? next.auto) : null;
      await this.store(tx, party.id, party.healthStatus, effective, next, null);
    }
  }

  /** Guarda sin tocar `updated_at` ni la versión: la salud es derivada, no una edición. */
  private async store(
    tx: Tx,
    partyId: string,
    previous: HealthStatus | null,
    effective: HealthStatus | null,
    reason: StoredReason | null,
    changedBy: string | null,
  ): Promise<void> {
    const now = this.clock.now();
    const json = reason ? JSON.stringify(reason) : null;
    const changed = previous !== effective;
    await tx.$executeRaw`
      UPDATE party SET health_status = ${effective}::health_status,
             health_is_manual = ${Boolean(reason?.manual)},
             health_reason = ${json}::jsonb,
             health_updated_at = CASE WHEN ${changed} THEN ${now} ELSE coalesce(health_updated_at, ${now}) END
       WHERE id = ${partyId}::uuid
         AND (health_status IS DISTINCT FROM ${effective}::health_status
              OR health_reason IS DISTINCT FROM ${json}::jsonb
              OR health_is_manual IS DISTINCT FROM ${Boolean(reason?.manual)})`;
    if (!changed) return;
    await tx.partyHealthHistory.create({
      data: {
        id: newId(),
        organizationId: currentOrganizationId(),
        partyId,
        fromStatus: previous,
        toStatus: effective,
        reason: (reason ?? {}) as Prisma.InputJsonObject,
        changedAt: now,
        changedBy,
      },
    });
    await this.outbox.record(tx, {
      eventType: DomainEventType.partyHealthChanged,
      entityType: 'party',
      entityId: partyId,
      payload: { from: previous, to: effective, manual: Boolean(reason?.manual) },
    });
  }

  // ── API ──────────────────────────────────────────────────────
  get(partyId: string): Promise<HealthDto> {
    const ctx = this.parties.current();
    return this.tenantDb.run(async (tx) => {
      const { party, record } = await this.parties.load(tx, ctx, partyId);
      return this.dto(tx, party, this.parties.allows(ctx, 'customers.edit', record));
    });
  }

  /** Override manual con motivo (R17), o vuelta al cálculo. Auditado. */
  set(partyId: string, input: SetHealth): Promise<HealthDto> {
    const ctx = this.parties.current();
    return this.tenantDb.run(async (tx) => {
      const { party } = await this.parties.load(tx, ctx, partyId, 'customers.edit', {
        lock: true,
      });
      if (party.relationshipStatus !== 'customer') throw invalid('status', 'not_customer');
      const stored = (party.healthReason as StoredReason | null) ?? {
        auto: null,
        reasons: [],
        manual: null,
      };
      const manual =
        input.mode === 'manual'
          ? {
              status: input.status,
              reason: input.reason,
              by: ctx.memberId,
              at: this.clock.now().toISOString(),
            }
          : null;
      const next: StoredReason = { ...stored, manual };
      const effective = manual?.status ?? stored.auto;
      await this.store(tx, partyId, party.healthStatus, effective, next, ctx.memberId);
      await this.audit.record(tx, {
        category: 'data',
        action: 'party.health_set',
        entityType: 'party',
        entityId: partyId,
        changes: {
          healthStatus: { from: party.healthStatus, to: effective },
          healthIsManual: { from: party.healthIsManual, to: Boolean(manual) },
        },
        ...(manual ? { context: { reason: manual.reason } } : {}),
      });
      if (!manual) await this.recompute(tx, [partyId]);
      const fresh = await tx.party.findFirstOrThrow({ where: { id: partyId } });
      return this.dto(tx, fresh, true);
    });
  }

  private async dto(
    tx: Tx,
    party: {
      id: string;
      relationshipStatus: string;
      healthStatus: HealthStatus | null;
      healthIsManual: boolean;
      healthReason: Prisma.JsonValue;
      healthUpdatedAt: Date | null;
    },
    canEdit: boolean,
  ): Promise<HealthDto> {
    const stored = (party.healthReason as StoredReason | null) ?? null;
    const history = await tx.partyHealthHistory.findMany({
      where: { partyId: party.id },
      orderBy: { changedAt: 'desc' },
      take: 20,
    });
    const members = await this.lookups.memberRefs(tx, [
      stored?.manual?.by,
      ...history.map((h) => h.changedBy),
    ]);
    return {
      status: party.healthStatus,
      isManual: party.healthIsManual,
      auto: stored?.auto ?? null,
      reasons: stored?.reasons ?? [],
      manual: stored?.manual
        ? {
            status: stored.manual.status,
            reason: stored.manual.reason,
            by: members.get(stored.manual.by ?? '') ?? null,
            at: stored.manual.at,
          }
        : null,
      updatedAt: party.healthUpdatedAt?.toISOString() ?? null,
      history: history.map((h) => ({
        from: h.fromStatus,
        to: h.toStatus,
        manual: Boolean((h.reason as Partial<StoredReason>).manual) && h.changedBy !== null,
        changedAt: h.changedAt.toISOString(),
        changedBy: members.get(h.changedBy ?? '') ?? null,
      })),
      can: { edit: canEdit && party.relationshipStatus === 'customer' },
    };
  }

  /** Para la configuración: los umbrales cambian el cálculo de todos los clientes. */
  async saveRules(tx: Tx, rules: HealthRules, memberId: string | null): Promise<void> {
    const before = await this.rules(tx);
    await tx.healthRuleSet.upsert({
      where: { organizationId: currentOrganizationId() },
      create: {
        organizationId: currentOrganizationId(),
        rules: rules as unknown as Prisma.InputJsonObject,
        updatedBy: memberId,
      },
      update: {
        rules: rules as unknown as Prisma.InputJsonObject,
        version: { increment: 1 },
        updatedBy: memberId,
      },
    });
    // La versión sube siempre (cubre todo el formulario); la auditoría, sólo si cambiaron.
    const keys = Object.keys(DEFAULT_HEALTH_RULES) as (keyof HealthRules)[];
    if (keys.every((k) => before.rules[k] === rules[k])) return;
    await this.audit.record(tx, {
      category: 'administration',
      action: 'health_rules.updated',
      entityType: 'settings',
      entityId: currentOrganizationId(),
      changes: { rules: { from: before.rules, to: rules } } as unknown as Prisma.InputJsonObject,
    });
  }
}
