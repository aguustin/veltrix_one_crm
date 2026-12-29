import { Inject, Injectable } from '@nestjs/common';
import {
  DomainEventType,
  ErrorCode,
  SECURITY_ALERT_DEFAULTS,
  SecurityAlertsSchema,
  type BaseCurrencyChangeDto,
  type BaseCurrencyPreview,
  type CategoryColor,
  type CreateListValue,
  type DeleteListValue,
  type Currencies,
  type ExchangeRateDto,
  type ListKey,
  type ListValueDto,
  type OrganizationSettings,
  type ReorderList,
  type UpdateListValue,
  type SecurityAlerts,
  type UpdateCurrencyPolicy,
  type UpdateOrganizationSettings,
  type UpsertRate,
} from '@crm/contracts';
import { Prisma, type ExchangeRate, type ListValue } from '@crm/db';
import { isValidTimeZone, resolveLocale } from '@crm/i18n';
import { newId, type Clock } from '@crm/shared';
import { CLOCK } from '../../core/clock/clock';
import { requestContext } from '../../core/context/request-context';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { Outbox } from '../../core/outbox/outbox';
import { AuditService, diff } from '../audit/audit.service';
import { CurrencyService } from './currency.service';

type Fields = Record<string, unknown>;

const CURRENCIES = new Set(Intl.supportedValuesOf('currency'));
const invalid = (path: string, code: string) =>
  new AppError(ErrorCode.validationFailed, undefined, [{ path, code }]);
const dateOnly = (d: Date) => d.toISOString().slice(0, 10);

const toListValue = (v: ListValue): ListValueDto => ({
  id: v.id,
  key: v.key,
  label: v.label as ListValueDto['label'],
  color: v.color as CategoryColor | null,
  isActive: v.isActive,
  isSystem: v.isSystem,
  sort: v.sort,
  version: v.version,
});
const toRate = (r: ExchangeRate): ExchangeRateDto => ({
  id: r.id,
  currency: r.currency,
  date: dateOnly(r.rateDate),
  rateToBase: r.rateToBase.toFixed(),
  source: r.source,
});

/** Umbrales guardados, completados con los valores iniciales. */
export const securityAlertsOf = (s: { securityAlerts: unknown }): SecurityAlerts =>
  SecurityAlertsSchema.safeParse({
    ...SECURITY_ALERT_DEFAULTS,
    ...((s.securityAlerts ?? {}) as object),
  }).data ?? SECURITY_ALERT_DEFAULTS;

/** Configuración de la organización: datos generales, listas, monedas y tasas manuales. */
@Injectable()
export class SettingsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly currency: CurrencyService,
  ) {}

  // ── Organización ─────────────────────────────────────────────
  getOrganization(): Promise<OrganizationSettings> {
    return this.tenantDb.run((tx) => this.readOrganization(tx));
  }

  updateOrganization(input: UpdateOrganizationSettings): Promise<OrganizationSettings> {
    const { version, ...fields } = input;
    if (fields.timezone && !isValidTimeZone(fields.timezone)) {
      throw invalid('timezone', 'invalid_timezone');
    }
    if (fields.baseCurrency) this.assertCurrency(fields.baseCurrency, 'baseCurrency');
    return this.tenantDb.run(async (tx) => {
      // El bloqueo evita cargar una tasa mientras se cambia la moneda base.
      await this.lockSettings(tx);
      const before = await this.readOrganization(tx);
      if (before.version !== version) throw new AppError(ErrorCode.versionConflict);
      if (
        fields.baseCurrency &&
        fields.baseCurrency !== before.baseCurrency &&
        before.baseCurrencyLocked
      ) {
        throw new AppError(ErrorCode.conflict, undefined, [
          { path: 'baseCurrency', code: 'base_currency_locked' },
        ]);
      }
      const changes = diff<Fields>(before, fields);
      if (Object.keys(changes).length === 0) return before;
      if (fields.baseCurrency) {
        // La moneda base está siempre habilitada: no figura entre las adicionales.
        await tx.currencySetting.deleteMany({ where: { currency: fields.baseCurrency } });
      }
      await tx.orgSettings.update({
        where: { organizationId: currentOrganizationId() },
        data: { ...fields, version: { increment: 1 } },
      });
      await this.record(tx, 'organization.settings_updated', currentOrganizationId(), changes);
      return this.readOrganization(tx);
    });
  }

  // ── Listas ───────────────────────────────────────────────────
  listValues(listKey: ListKey): Promise<{ items: ListValueDto[] }> {
    return this.tenantDb.run(async (tx) => ({ items: await this.readList(tx, listKey) }));
  }

  createListValue(listKey: ListKey, input: CreateListValue): Promise<ListValueDto> {
    return this.tenantDb.run(async (tx) => {
      const items = await this.readList(tx, listKey);
      this.assertUniqueLabel(items, input.label.es);
      const id = newId();
      const created = await tx.listValue.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          listKey,
          key: `custom_${id}`,
          label: input.label,
          color: input.color ?? null,
          sort: Math.max(0, ...items.map((i) => i.sort)) + 1,
          createdBy: this.actor(),
          updatedBy: this.actor(),
        },
      });
      await this.record(
        tx,
        'list_value.created',
        id,
        diff<Fields>({}, { listKey, label: input.label }),
      );
      return toListValue(created);
    });
  }

  updateListValue(
    listKey: ListKey,
    id: string,
    { version, ...fields }: UpdateListValue,
  ): Promise<ListValueDto> {
    return this.tenantDb.run(async (tx) => {
      const items = await this.readList(tx, listKey);
      const before = items.find((i) => i.id === id);
      if (!before) throw new AppError(ErrorCode.notFound);
      if (before.version !== version) throw new AppError(ErrorCode.versionConflict);
      if (fields.label) this.assertUniqueLabel(items, fields.label.es, id);
      const saved = await tx.listValue.update({
        where: { id },
        data: { ...fields, updatedBy: this.actor(), version: { increment: 1 } },
      });
      await this.record(tx, 'list_value.updated', id, diff<Fields>(before, fields));
      return toListValue(saved);
    });
  }

  reorderList(listKey: ListKey, { ids }: ReorderList): Promise<{ items: ListValueDto[] }> {
    return this.tenantDb.run(async (tx) => {
      const before = (await this.readList(tx, listKey)).map((i) => i.id);
      if (ids.length !== before.length || new Set([...ids, ...before]).size !== before.length) {
        // La lista cambió mientras se ordenaba.
        throw new AppError(ErrorCode.versionConflict);
      }
      for (const [index, id] of ids.entries()) {
        await tx.listValue.update({ where: { id }, data: { sort: index + 1 } });
      }
      await this.record(tx, 'list.reordered', listKey, { order: { from: before, to: ids } });
      return { items: await this.readList(tx, listKey) };
    });
  }

  /** Elimina un valor. Si hay registros que lo usan, exige otro que lo reemplace. */
  deleteListValue(
    listKey: ListKey,
    id: string,
    { replaceWith }: DeleteListValue = {},
  ): Promise<void> {
    return this.tenantDb.run(
      async (tx) => {
        const values = await this.readList(tx, listKey);
        const value = values.find((v) => v.id === id);
        if (!value) throw new AppError(ErrorCode.notFound);
        if (value.isSystem) throw new AppError(ErrorCode.conflict, 'Valor del sistema');
        if (replaceWith === id || (replaceWith && !values.some((v) => v.id === replaceWith))) {
          throw invalid('replaceWith', 'not_found');
        }
        if (replaceWith) await this.replaceListValue(tx, listKey, id, replaceWith);
        else if ((await this.listValueUsage(tx, listKey, id)) > 0) {
          throw new AppError(ErrorCode.conflict, undefined, [{ path: 'id', code: 'in_use' }]);
        }
        await tx.listValue.delete({ where: { id } });
        await this.record(tx, 'list_value.deleted', id, {
          listKey: { from: listKey, to: null },
          label: { from: value.label, to: null },
          ...(replaceWith ? { replacedBy: { from: null, to: replaceWith } } : {}),
        });
      },
      { timeoutMs: 60_000 },
    );
  }

  /** Cada etapa agrega aquí las columnas que usan sus listas. Incluye la papelera. */
  private async listValueUsage(tx: Tx, listKey: ListKey, id: string): Promise<number> {
    switch (listKey) {
      case 'industry':
        return tx.party.count({ where: { industryId: id } });
      case 'segment':
        return tx.party.count({ where: { segmentId: id } });
      case 'payment_terms':
        return tx.party.count({ where: { paymentTermsId: id } });
      case 'company_size':
        return tx.company.count({ where: { sizeId: id } });
      case 'contact_role':
        return tx.partyRelationshipRole.count({ where: { roleId: id } });
      case 'activity_category':
        return (
          (await tx.activity.count({ where: { categoryId: id } })) +
          (await tx.activityTemplate.count({ where: { categoryId: id } }))
        );
      case 'call_outcome':
      case 'meeting_outcome':
        return tx.activity.count({ where: { outcomeId: id } });
      case 'lead_source':
        return (
          (await tx.lead.count({ where: { sourceId: id } })) +
          (await tx.opportunity.count({ where: { sourceId: id } }))
        );
      case 'lost_reason':
        return tx.opportunity.count({ where: { lostReasonId: id } });
      case 'opportunity_contact_role':
        return tx.opportunityContact.count({ where: { roleId: id } });
      case 'disqualify_reason':
        return tx.lead.count({ where: { disqualifyReasonId: id } });
      default:
        return 0;
    }
  }

  private async replaceListValue(
    tx: Tx,
    listKey: ListKey,
    from: string,
    to: string,
  ): Promise<void> {
    if (listKey === 'industry') {
      await tx.party.updateMany({ where: { industryId: from }, data: { industryId: to } });
    } else if (listKey === 'segment') {
      await tx.party.updateMany({ where: { segmentId: from }, data: { segmentId: to } });
    } else if (listKey === 'payment_terms') {
      await tx.party.updateMany({ where: { paymentTermsId: from }, data: { paymentTermsId: to } });
    } else if (listKey === 'company_size') {
      await tx.company.updateMany({ where: { sizeId: from }, data: { sizeId: to } });
    } else if (listKey === 'contact_role') {
      // Un vínculo puede tener ya el rol de reemplazo: en ese caso sólo se quita el anterior.
      await tx.$executeRaw`
        INSERT INTO party_relationship_role (organization_id, relationship_id, contact_role_id)
        SELECT organization_id, relationship_id, ${to}::uuid FROM party_relationship_role
         WHERE contact_role_id = ${from}::uuid ON CONFLICT DO NOTHING`;
      await tx.partyRelationshipRole.deleteMany({ where: { roleId: from } });
    } else if (listKey === 'activity_category') {
      await tx.activity.updateMany({ where: { categoryId: from }, data: { categoryId: to } });
      await tx.activityTemplate.updateMany({
        where: { categoryId: from },
        data: { categoryId: to },
      });
      // Las próximas repeticiones se crean con estos datos.
      await tx.$executeRaw`
        UPDATE activity_recurrence SET template = jsonb_set(template, '{categoryId}', to_jsonb(${to}::text))
         WHERE template->>'categoryId' = ${from}`;
    } else if (listKey === 'call_outcome' || listKey === 'meeting_outcome') {
      await tx.activity.updateMany({ where: { outcomeId: from }, data: { outcomeId: to } });
    } else if (listKey === 'lead_source') {
      await tx.lead.updateMany({ where: { sourceId: from }, data: { sourceId: to } });
      await tx.opportunity.updateMany({ where: { sourceId: from }, data: { sourceId: to } });
    } else if (listKey === 'lost_reason') {
      await tx.opportunity.updateMany({
        where: { lostReasonId: from },
        data: { lostReasonId: to },
      });
    } else if (listKey === 'opportunity_contact_role') {
      await tx.opportunityContact.updateMany({ where: { roleId: from }, data: { roleId: to } });
    } else if (listKey === 'disqualify_reason') {
      await tx.lead.updateMany({
        where: { disqualifyReasonId: from },
        data: { disqualifyReasonId: to },
      });
    }
  }

  // ── Monedas y tasas ──────────────────────────────────────────
  currencies(): Promise<Currencies> {
    return this.tenantDb.run((tx) => this.readCurrencies(tx));
  }

  enableCurrency(currency: string): Promise<Currencies> {
    this.assertCurrency(currency, 'currency');
    return this.tenantDb.run(async (tx) => {
      const { baseCurrency } = await this.lockSettings(tx);
      if (!baseCurrency) throw invalid('baseCurrency', 'base_currency_required');
      if (currency === baseCurrency) throw invalid('currency', 'is_base_currency');
      const organizationId = currentOrganizationId();
      await tx.currencySetting.upsert({
        where: { organizationId_currency: { organizationId, currency } },
        create: { organizationId, currency, isEnabled: true },
        update: { isEnabled: true },
      });
      await this.record(tx, 'currency.enabled', currency, { isEnabled: { from: false, to: true } });
      return this.readCurrencies(tx);
    });
  }

  /** Deshabilitar conserva las tasas: los importes ya registrados siguen convirtiéndose. */
  disableCurrency(currency: string): Promise<Currencies> {
    return this.tenantDb.run(async (tx) => {
      const { count } = await tx.currencySetting.updateMany({
        where: { currency, isEnabled: true },
        data: { isEnabled: false },
      });
      if (count === 0) throw new AppError(ErrorCode.notFound);
      await this.record(tx, 'currency.disabled', currency, {
        isEnabled: { from: true, to: false },
      });
      return this.readCurrencies(tx);
    });
  }

  /** E13 (D09 P2): política de conversión y tasas automáticas. */
  updateCurrencyPolicy(input: UpdateCurrencyPolicy): Promise<Currencies> {
    return this.tenantDb.run(async (tx) => {
      await this.currency.updatePolicy(tx, input);
      return this.readCurrencies(tx);
    });
  }

  /** Trae ahora las tasas del día del proveedor. */
  async syncRates(): Promise<Currencies> {
    await this.currency.sync(currentOrganizationId(), true);
    return this.currencies();
  }

  baseCurrencyPreview(to: string): Promise<BaseCurrencyPreview> {
    return this.tenantDb.run((tx) => this.currency.preview(tx, to));
  }

  startBaseCurrencyChange(to: string): Promise<BaseCurrencyChangeDto> {
    return this.tenantDb.run((tx) => this.currency.start(tx, to));
  }

  // ── Alertas de actividad sospechosa (E13) ────────────────────
  securityAlerts(): Promise<SecurityAlerts> {
    return this.tenantDb.run(async (tx) =>
      securityAlertsOf(await tx.orgSettings.findFirstOrThrow()),
    );
  }

  updateSecurityAlerts(input: SecurityAlerts): Promise<SecurityAlerts> {
    return this.tenantDb.run(async (tx) => {
      const before = securityAlertsOf(await tx.orgSettings.findFirstOrThrow());
      await tx.orgSettings.update({
        where: { organizationId: currentOrganizationId() },
        data: { securityAlerts: input, version: { increment: 1 } },
      });
      await this.record(
        tx,
        'settings.security_alerts_updated',
        currentOrganizationId(),
        diff<Record<string, unknown>>(before, input),
      );
      return input;
    });
  }

  rates(currency: string): Promise<{ items: ExchangeRateDto[] }> {
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.exchangeRate.findMany({
        where: { currency },
        orderBy: { rateDate: 'desc' },
        take: 200,
      });
      return { items: rows.map(toRate) };
    });
  }

  /** Carga o corrige la tasa de un día. Admite fechas pasadas y hasta mañana (zonas horarias). */
  upsertRate(currency: string, input: UpsertRate): Promise<ExchangeRateDto> {
    const rateDate = new Date(`${input.date}T00:00:00Z`);
    if (rateDate.getTime() > this.clock.now().getTime() + 24 * 60 * 60 * 1000) {
      throw invalid('date', 'future_date');
    }
    return this.tenantDb.run(async (tx) => {
      await this.lockSettings(tx);
      const enabled = await tx.currencySetting.count({ where: { currency, isEnabled: true } });
      if (enabled === 0) throw new AppError(ErrorCode.notFound);
      const organizationId = currentOrganizationId();
      const where = {
        organizationId_currency_rateDate: { organizationId, currency, rateDate },
      };
      const before = await tx.exchangeRate.findFirst({ where: { currency, rateDate } });
      const rateToBase = new Prisma.Decimal(input.rateToBase);
      const saved = await tx.exchangeRate.upsert({
        where,
        create: {
          id: newId(),
          organizationId,
          currency,
          rateDate,
          rateToBase,
          source: 'manual',
          updatedBy: this.actor(),
        },
        update: { rateToBase, source: 'manual', updatedBy: this.actor() },
      });
      await this.record(tx, 'exchange_rate.saved', `${currency}:${input.date}`, {
        rateToBase: { from: before?.rateToBase.toFixed() ?? null, to: saved.rateToBase.toFixed() },
      });
      return toRate(saved);
    });
  }

  deleteRate(currency: string, id: string): Promise<void> {
    return this.tenantDb.run(async (tx) => {
      const rate = await tx.exchangeRate.findFirst({ where: { id, currency } });
      if (!rate) throw new AppError(ErrorCode.notFound);
      await tx.exchangeRate.delete({ where: { id } });
      await this.record(tx, 'exchange_rate.deleted', `${currency}:${dateOnly(rate.rateDate)}`, {
        rateToBase: { from: rate.rateToBase.toFixed(), to: null },
      });
    });
  }

  // ── Internos ─────────────────────────────────────────────────
  private async readOrganization(tx: Tx): Promise<OrganizationSettings> {
    const org = await tx.organizationRef.findFirstOrThrow({ include: { settings: true } });
    if (!org.settings) throw new AppError(ErrorCode.organizationUnavailable);
    const s = org.settings;
    return {
      name: org.name,
      baseCurrency: s.baseCurrency,
      baseCurrencyLocked: (await tx.exchangeRate.count()) > 0,
      defaultLocale: resolveLocale(s.defaultLocale),
      timezone: s.timezone,
      fiscalYearStartMonth: s.fiscalYearStartMonth,
      weekStart: s.weekStart,
      defaultReminderMinutes: s.defaultReminderMinutes,
      version: s.version,
    };
  }

  private async lockSettings(tx: Tx): Promise<{ baseCurrency: string | null }> {
    const [row] = await tx.$queryRaw<{ baseCurrency: string | null }[]>`
      SELECT base_currency AS "baseCurrency" FROM org_settings
       WHERE organization_id = ${currentOrganizationId()}::uuid FOR UPDATE`;
    if (!row) throw new AppError(ErrorCode.organizationUnavailable);
    return row;
  }

  private async readList(tx: Tx, listKey: ListKey): Promise<ListValueDto[]> {
    const rows = await tx.listValue.findMany({
      where: { listKey },
      orderBy: [{ sort: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toListValue);
  }

  private async readCurrencies(tx: Tx): Promise<Currencies> {
    const { baseCurrency } = await tx.orgSettings.findFirstOrThrow();
    const enabled = await tx.currencySetting.findMany({
      where: { isEnabled: true },
      orderBy: { currency: 'asc' },
    });
    const latest = await tx.exchangeRate.findMany({
      where: { currency: { in: enabled.map((c) => c.currency) } },
      orderBy: [{ currency: 'asc' }, { rateDate: 'desc' }],
      distinct: ['currency'],
    });
    return {
      baseCurrency,
      currencies: enabled.map(({ currency }) => {
        const rate = latest.find((r) => r.currency === currency);
        return { currency, latest: rate ? toRate(rate) : null };
      }),
      ...(await this.currency.state(tx)),
    };
  }

  private assertUniqueLabel(items: ListValueDto[], es: string, exceptId?: string): void {
    const same = (v: string) => v.localeCompare(es, 'es', { sensitivity: 'base' }) === 0;
    if (items.some((i) => i.id !== exceptId && same(i.label.es))) {
      throw new AppError(ErrorCode.conflict, undefined, [{ path: 'label.es', code: 'duplicated' }]);
    }
  }

  private assertCurrency(currency: string, path: string): void {
    if (!CURRENCIES.has(currency)) throw invalid(path, 'invalid_currency');
  }

  private actor(): string | null {
    return requestContext.get()?.memberId ?? null;
  }

  private async record(
    tx: Tx,
    action: string,
    entityId: string,
    changes: Prisma.InputJsonObject,
  ): Promise<void> {
    await this.audit.record(tx, {
      category: 'administration',
      action,
      entityType: 'settings',
      entityId,
      changes,
    });
    await this.outbox.record(tx, {
      eventType: DomainEventType.settingsUpdated,
      entityType: 'settings',
      entityId,
      payload: { action },
    });
  }
}
