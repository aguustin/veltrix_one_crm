import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import {
  BASE_CURRENCY_CHANGE_DAYS,
  ErrorCode,
  type BaseCurrencyBlocker,
  type BaseCurrencyChangeDto,
  type BaseCurrencyPreview,
  type Currencies,
  type UpdateCurrencyPolicy,
} from '@crm/contracts';
import { Prisma, type BaseCurrencyChange } from '@crm/db';
import { localDate, newId, type Clock } from '@crm/shared';
import type { Job } from 'bullmq';
import type { Redis } from 'ioredis';
import { CLOCK } from '../../core/clock/clock';
import { requestContext } from '../../core/context/request-context';
import { currentOrganizationId, onCommit, type Tx } from '../../core/db/prisma.service';
import { SystemDb } from '../../core/db/system-db';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { JobRegistry } from '../../core/queue/job-registry';
import { QueueService } from '../../core/queue/queue.service';
import { jobId, QueueName } from '../../core/queue/queues';
import { Scheduler } from '../../core/queue/scheduler';
import { REDIS } from '../../core/redis/redis.module';
import { AuditService } from '../audit/audit.service';
import { RATE_PROVIDER, type RateProvider } from './rate-provider';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const SYNC_JOB = 'currency.rate-sync';
const CHANGE_JOB = 'currency.base-change';
/** Un cambio pendiente que la cola no tomó se retoma pasado este plazo. */
const STUCK_MS = 10 * 60 * 1000;

interface ChangeJob {
  organizationId: string;
  changeId: string;
}

/** Columnas en moneda base que reconvierte el cambio de moneda base, con la fecha de cada valor. */
interface BaseColumns {
  table: string;
  /** Expresión de la fecha del valor (AAAA-MM-DD) sobre el alias `t`. */
  day: string;
  amounts: string[];
  /** Tasa "moneda del registro → base" y la columna de su moneda. */
  fx?: { column: string; currency: string };
  /** Filas con algún valor que convertir. */
  where: string;
}

/**
 * Lo que se reconvierte (docs/arquitectura.md §20). La fecha es la del valor: el cierre, el cambio de
 * etapa, el último recálculo de la versión, el inicio del período o el día de la foto.
 */
const TABLES: BaseColumns[] = [
  {
    table: 'opportunity',
    day: `(COALESCE(t.closed_at, t.updated_at) AT TIME ZONE $tz)::date`,
    amounts: ['amount_base'],
    fx: { column: 'fx_rate', currency: 'currency' },
    where: 't.amount_base IS NOT NULL OR t.fx_rate IS NOT NULL',
  },
  {
    table: 'opportunity_stage_history',
    day: `(t.changed_at AT TIME ZONE $tz)::date`,
    amounts: ['amount_base_at_change'],
    where: 't.amount_base_at_change IS NOT NULL',
  },
  {
    table: 'proposal_version',
    day: `(t.updated_at AT TIME ZONE $tz)::date`,
    amounts: ['total_base'],
    fx: { column: 'fx_rate_to_base', currency: 'currency' },
    where: 't.total_base IS NOT NULL OR t.fx_rate_to_base IS NOT NULL',
  },
  {
    table: 'service_term',
    day: 't.start_date',
    amounts: ['amount_base'],
    fx: { column: 'fx_rate', currency: 'currency' },
    where: 't.amount_base IS NOT NULL OR t.fx_rate IS NOT NULL',
  },
  {
    table: 'pipeline_snapshot',
    day: 't.snapshot_date',
    amounts: ['amount_base', 'weighted_base', 'stalled_amount_base'],
    where: 'TRUE',
  },
  {
    table: 'forecast_snapshot',
    day: 't.snapshot_date',
    amounts: ['won_base', 'commit_base', 'weighted_base', 'pipeline_base'],
    where: 'TRUE',
  },
  {
    table: 'goal_progress_snapshot',
    day: 't.snapshot_date',
    amounts: ['actual_value', 'expected_value'],
    // Sólo los objetivos de importe: las cantidades no tienen moneda.
    where: `EXISTS (SELECT 1 FROM goal g WHERE g.id = t.goal_id
                     AND g.metric IN ('won_amount', 'renewals_amount'))`,
  },
  {
    table: 'forecast_adjustment',
    day: `(t.created_at AT TIME ZONE $tz)::date`,
    amounts: ['amount'],
    where: 't.amount IS NOT NULL',
  },
];

/** Tasa de la nueva moneda en la fecha `day`, o la anterior más reciente. */
const factorSql = (day: string) =>
  `(SELECT r.rate_to_base FROM exchange_rate r
     WHERE r.currency = $to AND r.rate_date <= ${day}
     ORDER BY r.rate_date DESC LIMIT 1)`;

/**
 * Reemplaza los parámetros con nombre (`$to`, `$tz`, `$from`) por posicionales, sólo los que la
 * consulta usa: Postgres rechaza un parámetro sin usar porque no puede deducir su tipo.
 */
const bind = (
  sql: string,
  values: { to: string; tz: string; from?: string },
): [string, ...string[]] => {
  const order: ('to' | 'tz' | 'from')[] = [];
  const out = sql.replace(/\$(to|tz|from)\b/g, (_, name: 'to' | 'tz' | 'from') => {
    if (!order.includes(name)) order.push(name);
    return `$${order.indexOf(name) + 1}`;
  });
  return [out, ...order.map((n) => values[n] as string)];
};

/**
 * Política de conversión, tasas automáticas y cambio de moneda base (D09 P2, E13; decidido el
 * 2026-12-28).
 */
@Injectable()
export class CurrencyService implements OnModuleInit {
  private readonly logger = new Logger(CurrencyService.name);

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly systemDb: SystemDb,
    private readonly audit: AuditService,
    private readonly jobs: JobRegistry,
    private readonly queues: QueueService,
    private readonly scheduler: Scheduler,
    @Inject(RATE_PROVIDER) private readonly provider: RateProvider,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    // Cada hora: las tasas del día de cada organización (una vez por día local) y los cambios de
    // moneda base que la cola no llegó a tomar.
    this.scheduler.register({
      id: 'currency-rate-sync',
      queue: QueueName.scheduled,
      jobName: SYNC_JOB,
      everyMs: HOUR_MS,
    });
    this.jobs.register(QueueName.scheduled, SYNC_JOB, async () => {
      let synced = 0;
      for (const o of (await this.systemDb.listOrganizations()).filter(
        (x) => x.status === 'active',
      )) {
        try {
          await requestContext.run(
            { requestId: `job:${SYNC_JOB}`, actorType: 'system', organizationId: o.id },
            async () => {
              if (await this.sync(o.id, false)) synced += 1;
              await this.resumeStuck(o.id);
            },
          );
        } catch (error) {
          this.logger.error({ organizationId: o.id, error }, 'tasas automáticas fallidas');
        }
      }
      return { synced };
    });
    this.jobs.register(QueueName.maintenance, CHANGE_JOB, (job: Job) => {
      const { organizationId, changeId } = job.data as ChangeJob;
      return requestContext.run(
        { requestId: `job:${job.id}`, actorType: 'system', organizationId },
        () => this.run(organizationId, changeId),
      );
    });
  }

  // ── Estado y política ────────────────────────────────────────
  async state(tx: Tx): Promise<Omit<Currencies, 'baseCurrency' | 'currencies'>> {
    const s = await tx.orgSettings.findFirstOrThrow();
    const last = await tx.baseCurrencyChange.findFirst({ orderBy: { requestedAt: 'desc' } });
    return {
      policy: {
        closed: s.fxClosedPolicy === 'current' ? 'current' : 'close',
        missing: s.fxMissingPolicy === 'none' ? 'none' : 'previous',
      },
      rateSync: {
        provider: this.provider.name,
        enabled: s.rateSyncEnabled && this.provider.name !== null,
        syncedAt: s.rateSyncedAt?.toISOString() ?? null,
      },
      baseChange: {
        last: last ? toChange(last) : null,
        nextAllowedAt: this.nextAllowed(s.baseCurrencyChangedAt)?.toISOString() ?? null,
      },
    };
  }

  /** Cambia la política o las tasas automáticas. La caché de reportes se invalida. */
  updatePolicy(tx: Tx, input: UpdateCurrencyPolicy): Promise<void> {
    return (async () => {
      if (input.rateSyncEnabled && this.provider.name === null) {
        throw new AppError(ErrorCode.validationFailed, undefined, [
          { path: 'rateSyncEnabled', code: 'no_provider' },
        ]);
      }
      const before = await tx.orgSettings.findFirstOrThrow();
      const data = {
        ...(input.closed ? { fxClosedPolicy: input.closed } : {}),
        ...(input.missing ? { fxMissingPolicy: input.missing } : {}),
        ...(input.rateSyncEnabled !== undefined ? { rateSyncEnabled: input.rateSyncEnabled } : {}),
      };
      await tx.orgSettings.update({
        where: { organizationId: currentOrganizationId() },
        data: { ...data, version: { increment: 1 } },
      });
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      if (input.closed && input.closed !== before.fxClosedPolicy) {
        changes.fxClosedPolicy = { from: before.fxClosedPolicy, to: input.closed };
      }
      if (input.missing && input.missing !== before.fxMissingPolicy) {
        changes.fxMissingPolicy = { from: before.fxMissingPolicy, to: input.missing };
      }
      if (input.rateSyncEnabled !== undefined && input.rateSyncEnabled !== before.rateSyncEnabled) {
        changes.rateSyncEnabled = { from: before.rateSyncEnabled, to: input.rateSyncEnabled };
      }
      if (Object.keys(changes).length === 0) return;
      await this.audit.record(tx, {
        category: 'administration',
        action: 'settings.currency_policy_updated',
        entityType: 'settings',
        entityId: currentOrganizationId(),
        changes: changes as Prisma.InputJsonObject,
      });
      const organizationId = currentOrganizationId();
      onCommit(() => {
        this.redis.incr(`report-gen:${organizationId}`).catch(() => undefined);
      });
      if (input.rateSyncEnabled && !before.rateSyncEnabled) {
        onCommit(() => {
          this.sync(organizationId, true).catch((error: unknown) =>
            this.logger.error({ organizationId, error }, 'tasas automáticas fallidas'),
          );
        });
      }
    })();
  }

  // ── Tasas automáticas ────────────────────────────────────────
  /**
   * Carga las tasas del día del proveedor para las monedas habilitadas. Una tasa manual del mismo
   * día nunca se pisa. `force`: aunque ya se hayan cargado hoy.
   */
  async sync(organizationId: string, force: boolean): Promise<boolean> {
    if (this.provider.name === null) return false;
    const now = this.clock.now();
    const plan = await this.tenantDb.run(
      async (tx) => {
        const s = await tx.orgSettings.findFirstOrThrow();
        if (!s.rateSyncEnabled || !s.baseCurrency) return null;
        const today = localDate(now, s.timezone);
        if (!force && s.rateSyncedAt && localDate(s.rateSyncedAt, s.timezone) === today) {
          return null;
        }
        const enabled = await tx.currencySetting.findMany({ where: { isEnabled: true } });
        return { base: s.baseCurrency, today, currencies: enabled.map((c) => c.currency) };
      },
      { organizationId },
    );
    if (!plan) return false;
    const rates = await this.provider.rates(plan.base, plan.currencies, plan.today);
    await this.tenantDb.run(
      async (tx) => {
        const date = new Date(`${plan.today}T00:00:00Z`);
        let saved = 0;
        for (const [currency, rate] of rates) {
          if (!plan.currencies.includes(currency)) continue;
          // `WHERE source = 'provider'`: si alguien la cargó a mano, queda la manual.
          saved += await tx.$executeRaw`
            INSERT INTO exchange_rate (id, organization_id, currency, rate_date, rate_to_base,
                                       source, created_at, updated_at)
            VALUES (${newId()}::uuid, ${organizationId}::uuid, ${currency}, ${date}::date,
                    ${rate}::numeric, 'provider', ${now}, ${now})
            ON CONFLICT (organization_id, currency, rate_date) DO UPDATE
              SET rate_to_base = EXCLUDED.rate_to_base, updated_at = EXCLUDED.updated_at
              WHERE exchange_rate.source = 'provider'`;
        }
        await tx.orgSettings.update({
          where: { organizationId },
          data: { rateSyncedAt: now },
        });
        await this.audit.record(tx, {
          category: 'administration',
          action: 'exchange_rate.synced',
          entityType: 'settings',
          entityId: organizationId,
          context: { provider: this.provider.name, day: plan.today, saved },
        });
      },
      { organizationId },
    );
    await this.redis.incr(`report-gen:${organizationId}`);
    return true;
  }

  // ── Cambio de moneda base ────────────────────────────────────
  preview(tx: Tx, to: string): Promise<BaseCurrencyPreview> {
    return this.inspect(tx, to);
  }

  /** Registra el cambio y lo encola. Se ejecuta en segundo plano. */
  async start(tx: Tx, to: string): Promise<BaseCurrencyChangeDto> {
    const organizationId = currentOrganizationId();
    // Serializa dos pedidos simultáneos.
    await tx.$queryRaw`SELECT organization_id FROM org_settings
                        WHERE organization_id = ${organizationId}::uuid FOR UPDATE`;
    const check = await this.inspect(tx, to);
    if (check.blockers.length > 0) {
      throw new AppError(
        ErrorCode.conflict,
        undefined,
        check.blockers.map((code) => ({ path: 'to', code })),
      );
    }
    const memberId = requestContext.get()?.memberId;
    if (!memberId) throw new AppError(ErrorCode.forbidden);
    const change = await tx.baseCurrencyChange.create({
      data: {
        id: newId(),
        organizationId,
        fromCurrency: check.from as string,
        toCurrency: to,
        requestedBy: memberId,
        counts: check.counts,
      },
    });
    await this.audit.record(tx, {
      category: 'administration',
      action: 'settings.base_currency_change_requested',
      entityType: 'settings',
      entityId: organizationId,
      changes: { baseCurrency: { from: check.from, to } },
      context: { changeId: change.id, counts: check.counts },
    });
    onCommit(() => {
      this.enqueue({ organizationId, changeId: change.id }).catch(() => undefined);
    });
    return toChange(change);
  }

  /**
   * Ejecuta el cambio en una sola transacción: si algo falla, no cambia nada. Cada importe en moneda
   * base se divide por la tasa de la nueva moneda en la fecha del valor (o la anterior más reciente).
   */
  async run(organizationId: string, changeId: string): Promise<unknown> {
    const claimed = await this.tenantDb.run(
      async (tx) =>
        (
          await tx.baseCurrencyChange.updateMany({
            where: { id: changeId, status: 'pending' },
            data: { status: 'running', startedAt: this.clock.now() },
          })
        ).count,
      { organizationId },
    );
    if (claimed === 0) return { skipped: true };
    try {
      const counts = await this.tenantDb.run((tx) => this.apply(tx, organizationId, changeId), {
        organizationId,
        timeoutMs: 10 * 60_000,
      });
      await this.redis.incr(`report-gen:${organizationId}`);
      return { counts };
    } catch (error) {
      const message = error instanceof AppError ? error.code : String(error).slice(0, 480);
      this.logger.error({ organizationId, changeId, error }, 'cambio de moneda base fallido');
      await this.tenantDb.run(
        (tx) =>
          tx.baseCurrencyChange.update({
            where: { id: changeId },
            data: { status: 'failed', error: message, finishedAt: this.clock.now() },
          }),
        { organizationId },
      );
      return { failed: message };
    }
  }

  private async apply(
    tx: Tx,
    organizationId: string,
    changeId: string,
  ): Promise<Record<string, number>> {
    await tx.$queryRaw`SELECT organization_id FROM org_settings
                        WHERE organization_id = ${organizationId}::uuid FOR UPDATE`;
    const change = await tx.baseCurrencyChange.findFirstOrThrow({ where: { id: changeId } });
    const to = change.toCurrency;
    const check = await this.inspect(tx, to, changeId);
    if (check.blockers.length > 0) throw new AppError(ErrorCode.conflict);
    const from = check.from as string;
    const { timezone } = await tx.orgSettings.findFirstOrThrow({ select: { timezone: true } });
    const counts: Record<string, number> = {};

    for (const t of TABLES) {
      const factor = factorSql(t.day);
      const sets = [
        ...t.amounts.map((c) => `${c} = round(t.${c} / x.f, 2)`),
        ...(t.fx
          ? [
              `${t.fx.column} = CASE WHEN t.${t.fx.currency} = $to THEN 1
                 WHEN t.${t.fx.column} IS NULL THEN NULL
                 ELSE round(t.${t.fx.column} / x.f, 10) END`,
            ]
          : []),
      ];
      const sql = `
        WITH x AS (SELECT t.id, ${factor} AS f FROM ${t.table} t WHERE ${t.where})
        UPDATE ${t.table} t SET ${sets.join(', ')}
          FROM x WHERE x.id = t.id`;
      // Una fila sin tasa: el asistente lo impide, pero se vuelve a comprobar en la transacción.
      const [missing] = await tx.$queryRawUnsafe<{ n: bigint }[]>(
        ...bind(`SELECT count(*) AS n FROM ${t.table} t WHERE (${t.where}) AND ${factor} IS NULL`, {
          to,
          tz: timezone,
        }),
      );
      if (Number(missing?.n ?? 0) > 0) throw new AppError(ErrorCode.conflict);
      if (t.table === 'opportunity_stage_history') {
        // Inmutable para la aplicación: lo reexpresa una función acotada (migración E13).
        const [row] = await tx.$queryRaw<{ n: number }[]>`
          SELECT app_rebase_stage_history(${to}, ${timezone}) AS n`;
        counts[t.table] = Number(row?.n ?? 0);
        continue;
      }
      counts[t.table] = await tx.$executeRawUnsafe(...bind(sql, { to, tz: timezone }));
    }

    // Las fotos de pipeline guardan las tasas usadas: se expresan contra la nueva base.
    await tx.$executeRawUnsafe(
      ...bind(
        `
        WITH x AS (SELECT t.id, ${factorSql('t.snapshot_date')} AS f FROM pipeline_snapshot t)
        UPDATE pipeline_snapshot t SET fx_rates_used =
          COALESCE((SELECT jsonb_object_agg(e.key, (round((e.value #>> '{}')::numeric / x.f, 10))::text)
                      FROM jsonb_each(t.fx_rates_used) e WHERE e.key <> $to), '{}'::jsonb)
          || jsonb_build_object($from::text, (round(1 / x.f, 10))::text)
          FROM x WHERE x.id = t.id`,
        { to, tz: timezone, from },
      ),
    );
    // La propuesta muestra el total de su versión vigente.
    await tx.$executeRaw`
      UPDATE proposal p SET total_base = v.total_base
        FROM proposal_version v WHERE v.id = p.current_version_id`;
    // Una meta sin moneda estaba en la base anterior: queda expresada en ella (y se convierte con la
    // tasa del inicio del período, como cualquier meta en otra moneda).
    counts.goal = await tx.goal
      .updateMany({ where: { currency: null }, data: { currency: from } })
      .then((r) => r.count);

    // Tasas: las demás monedas, contra la nueva base; la base anterior pasa a tener tasa; la nueva
    // deja de tenerla. Las anteriores a la primera tasa de la nueva moneda ya no se pueden expresar.
    const [dropped] = await tx.$queryRawUnsafe<{ n: bigint }[]>(
      ...bind(
        `
        WITH gone AS (
          DELETE FROM exchange_rate t
           WHERE t.currency <> $to AND ${factorSql('t.rate_date')} IS NULL
          RETURNING 1)
        SELECT count(*) AS n FROM gone`,
        { to, tz: timezone },
      ),
    );
    counts.exchange_rate_dropped = Number(dropped?.n ?? 0);
    counts.exchange_rate = await tx.$executeRawUnsafe(
      ...bind(
        `
        UPDATE exchange_rate t SET rate_to_base = round(t.rate_to_base / ${factorSql('t.rate_date')}, 10)
         WHERE t.currency <> $to`,
        { to, tz: timezone },
      ),
    );
    const now = this.clock.now();
    await tx.$executeRaw`
      INSERT INTO exchange_rate (id, organization_id, currency, rate_date, rate_to_base, source,
                                 created_at, updated_at, updated_by)
      SELECT gen_random_uuid(), organization_id, ${from}, rate_date, round(1 / rate_to_base, 10),
             source, ${now}, ${now}, updated_by
        FROM exchange_rate WHERE currency = ${to}`;
    await tx.exchangeRate.deleteMany({ where: { currency: to } });

    // Monedas: la anterior queda habilitada; la nueva ya es la base.
    await tx.currencySetting.deleteMany({ where: { currency: to } });
    await tx.currencySetting.upsert({
      where: { organizationId_currency: { organizationId, currency: from } },
      create: { organizationId, currency: from, isEnabled: true },
      update: { isEnabled: true },
    });
    await tx.orgSettings.update({
      where: { organizationId },
      data: { baseCurrency: to, baseCurrencyChangedAt: now, version: { increment: 1 } },
    });
    await tx.baseCurrencyChange.update({
      where: { id: changeId },
      data: { status: 'done', finishedAt: now, counts },
    });
    await this.audit.record(tx, {
      category: 'administration',
      action: 'settings.base_currency_changed',
      entityType: 'settings',
      entityId: organizationId,
      changes: { baseCurrency: { from, to } },
      context: { changeId, counts },
    });
    return counts;
  }

  /** Lo que impide el cambio y lo que se reconvertiría. `changeId`: el cambio que ya está en curso. */
  private async inspect(tx: Tx, to: string, changeId?: string): Promise<BaseCurrencyPreview> {
    const s = await tx.orgSettings.findFirstOrThrow();
    const { timezone } = s;
    const from = s.baseCurrency;
    const blockers: BaseCurrencyBlocker[] = [];
    if (!from) blockers.push('no_base');
    if (from === to) blockers.push('same');
    const enabled = await tx.currencySetting.findFirst({
      where: { currency: to, isEnabled: true },
    });
    if (!enabled) blockers.push('not_enabled');
    const first = await tx.exchangeRate.findFirst({
      where: { currency: to },
      orderBy: { rateDate: 'asc' },
      select: { rateDate: true },
    });
    if (!first) blockers.push('no_rate');
    const next = this.nextAllowed(s.baseCurrencyChangedAt);
    if (next && next > this.clock.now()) blockers.push('recent_change');
    const active = await tx.baseCurrencyChange.findFirst({
      where: {
        status: { in: ['pending', 'running'] },
        ...(changeId ? { id: { not: changeId } } : {}),
      },
    });
    if (active) blockers.push('in_progress');

    const counts: Record<string, number> = {};
    let earliest: string | null = null;
    for (const t of TABLES) {
      const [row] = await tx.$queryRawUnsafe<{ n: bigint; first: Date | null }[]>(
        ...bind(`SELECT count(*) AS n, min(${t.day}) AS first FROM ${t.table} t WHERE ${t.where}`, {
          to,
          tz: timezone,
        }),
      );
      counts[t.table] = Number(row?.n ?? 0);
      const day = row?.first ? row.first.toISOString().slice(0, 10) : null;
      if (day && (!earliest || day < earliest)) earliest = day;
    }
    const firstRate = first ? first.rateDate.toISOString().slice(0, 10) : null;
    if (firstRate && earliest && earliest < firstRate) blockers.push('missing_rates');
    return {
      from,
      to,
      blockers,
      firstRate,
      earliestNeeded: earliest,
      counts,
      nextAllowedAt: next?.toISOString() ?? null,
    };
  }

  private nextAllowed(changedAt: Date | null): Date | null {
    return changedAt ? new Date(changedAt.getTime() + BASE_CURRENCY_CHANGE_DAYS * DAY_MS) : null;
  }

  private async enqueue(data: ChangeJob): Promise<void> {
    await this.queues
      .get(QueueName.maintenance)
      .add(CHANGE_JOB, data, { jobId: jobId('base-change', data.changeId) });
  }

  /** Si la cola no tomó un cambio pendiente, se vuelve a encolar. */
  private async resumeStuck(organizationId: string): Promise<void> {
    const stuck = await this.tenantDb.run(
      (tx) =>
        tx.baseCurrencyChange.findMany({
          where: {
            status: 'pending',
            requestedAt: { lt: new Date(this.clock.now().getTime() - STUCK_MS) },
          },
          select: { id: true },
        }),
      { organizationId },
    );
    for (const c of stuck) await this.enqueue({ organizationId, changeId: c.id });
  }
}

const toChange = (c: BaseCurrencyChange): BaseCurrencyChangeDto => ({
  id: c.id,
  from: c.fromCurrency,
  to: c.toCurrency,
  status: c.status as BaseCurrencyChangeDto['status'],
  requestedAt: c.requestedAt.toISOString(),
  finishedAt: c.finishedAt?.toISOString() ?? null,
  error: c.error,
  counts: (c.counts ?? {}) as Record<string, number>,
});
