import { Injectable } from '@nestjs/common';
import {
  DomainEventType,
  ErrorCode,
  type BulkPriceChange,
  type CreateDiscountRule,
  type CreatePriceList,
  type DiscountRuleDto,
  type PriceListAssignments,
  type PriceListDto,
  type PriceListItem,
  type UpdateDiscountRule,
  type UpdatePriceList,
} from '@crm/contracts';
import { Prisma, type DiscountRule } from '@crm/db';
import { newId } from '@crm/shared';
import { priceOn } from '@crm/shared/commerce';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { Outbox } from '../../core/outbox/outbox';
import { AccessService } from '../access/access.service';
import { AuditService, diff } from '../audit/audit.service';
import { PartyAccess } from '../customers/party-access';
import { invalid } from '../customers/party-writer';
import { rateTable } from '../sales/money';
import { PreferencesService } from '../settings/preferences.service';
import { CatalogService } from './catalog.service';
import { dayOf, isoDay, labelOf } from './pricing';

const conflict = (path: string, code: string) =>
  new AppError(ErrorCode.conflict, undefined, [{ path, code }]);
type Fields = Record<string, unknown>;

/** Listas de precios, su asignación y las reglas de descuento (docs/ux-ui.md §7.7). */
@Injectable()
export class PriceListsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly parties: PartyAccess,
    private readonly catalog: CatalogService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    private readonly preferences: PreferencesService,
  ) {}

  // ── Listas ───────────────────────────────────────────────────
  list(): Promise<{ items: PriceListDto[] }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.priceList.findMany({
        orderBy: [{ currency: 'asc' }, { isDefault: 'desc' }, { name: 'asc' }],
        include: { assignments: true },
      });
      const counts = await tx.productPrice.groupBy({
        by: ['priceListId'],
        _count: { productId: true },
        where: { validTo: null },
      });
      const parties = await this.parties.refs(
        tx,
        ctx,
        rows.flatMap((r) => r.assignments.map((a) => a.partyId)),
      );
      return {
        items: rows.map((r) => ({
          id: r.id,
          name: r.name,
          currency: r.currency,
          isDefault: r.isDefault,
          validFrom: isoDay(r.validFrom),
          validTo: isoDay(r.validTo),
          isActive: r.isActive,
          parties: r.assignments.flatMap((a) => {
            const ref = a.partyId ? parties.get(a.partyId) : undefined;
            return ref ? [ref] : [];
          }),
          segmentIds: r.assignments.flatMap((a) => (a.segmentId ? [a.segmentId] : [])),
          productCount: counts.find((c) => c.priceListId === r.id)?._count.productId ?? 0,
          version: r.version,
        })),
      };
    });
  }

  create(input: CreatePriceList): Promise<{ id: string }> {
    return this.tenantDb.run(async (tx) => {
      await this.assertCurrency(tx, input.currency);
      this.assertValidity(input.validFrom ?? null, input.validTo ?? null);
      const isDefault = input.isDefault ?? false;
      if (isDefault && input.isActive === false) throw invalid('isDefault', 'inactive');
      if (isDefault) await this.clearDefault(tx, input.currency);
      const id = newId();
      await tx.priceList.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          name: input.name,
          currency: input.currency,
          isDefault,
          validFrom: input.validFrom ? dayOf(input.validFrom) : null,
          validTo: input.validTo ? dayOf(input.validTo) : null,
          isActive: input.isActive ?? true,
        },
      });
      await this.record(tx, 'catalog.price_list_created', id, {
        name: input.name,
        currency: input.currency,
      });
      return { id };
    });
  }

  update(id: string, { version, ...input }: UpdatePriceList): Promise<void> {
    return this.tenantDb.run(async (tx) => {
      const l = await this.load(tx, id);
      if (l.version !== version) throw new AppError(ErrorCode.versionConflict);
      const validFrom = input.validFrom === undefined ? isoDay(l.validFrom) : input.validFrom;
      const validTo = input.validTo === undefined ? isoDay(l.validTo) : input.validTo;
      this.assertValidity(validFrom, validTo);
      const isActive = input.isActive ?? l.isActive;
      const isDefault = input.isDefault ?? l.isDefault;
      if (isDefault && !isActive) throw invalid('isActive', 'default_list');
      if (isDefault && !l.isDefault) await this.clearDefault(tx, l.currency);
      await tx.priceList.update({
        where: { id },
        data: {
          ...(input.name ? { name: input.name } : {}),
          validFrom: validFrom ? dayOf(validFrom) : null,
          validTo: validTo ? dayOf(validTo) : null,
          isActive,
          isDefault,
          version: { increment: 1 },
        },
      });
      await this.audit.record(tx, {
        category: 'data',
        action: 'catalog.price_list_updated',
        entityType: 'price_list',
        entityId: id,
        changes: diff<Fields>(
          {
            name: l.name,
            validFrom: isoDay(l.validFrom),
            validTo: isoDay(l.validTo),
            isActive: l.isActive,
            isDefault: l.isDefault,
          },
          { name: input.name ?? l.name, validFrom, validTo, isActive, isDefault },
        ) as Prisma.InputJsonObject,
      });
    });
  }

  /** Una lista usada en propuestas no se elimina: se desactiva. */
  delete(id: string): Promise<void> {
    return this.tenantDb.run(async (tx) => {
      const l = await this.load(tx, id);
      if ((await tx.proposalVersion.count({ where: { priceListId: id } })) > 0) {
        throw conflict('id', 'in_use');
      }
      await tx.discountRule.updateMany({
        where: { scopeType: 'price_list', scopeId: id },
        data: { isActive: false },
      });
      await tx.priceList.delete({ where: { id } });
      await this.record(tx, 'catalog.price_list_deleted', id, { name: l.name });
    });
  }

  /** Un cliente tiene a lo sumo una lista propia por moneda. */
  assign(id: string, input: PriceListAssignments): Promise<void> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const l = await this.load(tx, id);
      const partyIds = [...new Set(input.partyIds)];
      const segmentIds = [...new Set(input.segmentIds)];
      const refs = await this.parties.refs(tx, ctx, partyIds);
      if (partyIds.some((p) => !refs.has(p) || refs.get(p)?.id !== p))
        throw invalid('partyIds', 'not_found');
      if (segmentIds.length) {
        const found = await tx.listValue.count({
          where: { id: { in: segmentIds }, listKey: 'segment' },
        });
        if (found !== segmentIds.length) throw invalid('segmentIds', 'not_found');
      }
      const taken = await tx.priceListAssignment.findMany({
        where: {
          partyId: { in: partyIds },
          priceListId: { not: id },
          priceList: { currency: l.currency },
        },
        select: { partyId: true },
      });
      if (taken.length > 0) {
        throw new AppError(
          ErrorCode.conflict,
          undefined,
          taken.map((t) => ({ path: `partyIds.${t.partyId}`, code: 'has_list' })),
        );
      }
      await tx.priceListAssignment.deleteMany({ where: { priceListId: id } });
      await tx.priceListAssignment.createMany({
        data: [
          ...partyIds.map((partyId) => ({
            id: newId(),
            organizationId: currentOrganizationId(),
            priceListId: id,
            partyId,
          })),
          ...segmentIds.map((segmentId) => ({
            id: newId(),
            organizationId: currentOrganizationId(),
            priceListId: id,
            segmentId,
          })),
        ],
      });
      await this.record(tx, 'catalog.price_list_assigned', id, {
        parties: partyIds.length,
        segments: segmentIds.length,
      });
    });
  }

  /** Editor de la lista: productos con precio habitual y temporales. */
  items(id: string): Promise<{ items: PriceListItem[] }> {
    return this.tenantDb.run(async (tx) => {
      await this.load(tx, id);
      const prices = await tx.productPrice.findMany({
        where: { priceListId: id },
        include: { product: true },
        orderBy: [{ validFrom: 'asc' }],
      });
      const byProduct = new Map<string, PriceListItem>();
      for (const p of prices) {
        const item = byProduct.get(p.productId) ?? {
          product: {
            id: p.product.id,
            kind: p.product.kind,
            code: p.product.code,
            name: p.product.name,
            isActive: p.product.isActive,
          },
          regular: null,
          temporary: [],
        };
        if (p.validTo === null) {
          item.regular = {
            id: p.id,
            unitPrice: p.unitPrice.toFixed(4),
            validFrom: isoDay(p.validFrom) as string,
          };
        } else {
          item.temporary.push({
            id: p.id,
            unitPrice: p.unitPrice.toFixed(4),
            validFrom: isoDay(p.validFrom) as string,
            validTo: isoDay(p.validTo) as string,
          });
        }
        byProduct.set(p.productId, item);
      }
      return {
        items: [...byProduct.values()].sort((a, b) => a.product.name.localeCompare(b.product.name)),
      };
    });
  }

  /**
   * Carga masiva por porcentaje: toma el precio vigente en `validFrom` de la lista base y lo
   * escribe en esta lista (habitual o temporal). Entre monedas convierte con las tasas del día.
   */
  bulk(id: string, input: BulkPriceChange): Promise<{ updated: number; skipped: number }> {
    return this.tenantDb.run(
      async (tx) => {
        const target = await this.load(tx, id);
        const source = await this.load(tx, input.sourcePriceListId, 'sourcePriceListId');
        let factor = new Prisma.Decimal(1).add(new Prisma.Decimal(input.percent).div(100));
        if (source.currency !== target.currency) {
          const rates = await rateTable(tx, await this.catalog.today(tx));
          const from = rates.value('1', source.currency);
          const to = rates.value('1', target.currency);
          if (!from.value || !to.value || to.value.isZero())
            throw invalid('sourcePriceListId', 'missing_rate');
          factor = factor.mul(from.value).div(to.value);
        }
        const rows = await tx.productPrice.findMany({
          where: {
            priceListId: source.id,
            ...(input.productIds ? { productId: { in: input.productIds } } : {}),
            product: { isActive: true },
          },
        });
        const byProduct = new Map<string, typeof rows>();
        for (const r of rows)
          byProduct.set(r.productId, [...(byProduct.get(r.productId) ?? []), r]);
        let updated = 0;
        let skipped = 0;
        const validTo = input.temporary?.validTo ?? null;
        for (const [productId, candidates] of byProduct) {
          const base = priceOn(
            candidates.map((c) => ({
              unitPrice: c.unitPrice.toFixed(4),
              validFrom: isoDay(c.validFrom) as string,
              validTo: isoDay(c.validTo),
            })),
            input.validFrom,
          );
          if (!base) {
            skipped += 1;
            continue;
          }
          const unitPrice = new Prisma.Decimal(base.unitPrice).mul(factor).toDecimalPlaces(4);
          const product = await tx.product.findFirstOrThrow({ where: { id: productId } });
          const existing = await tx.productPrice.findMany({
            where: { priceListId: id, productId },
          });
          if (validTo === null) {
            const regular = existing.find((e) => e.validTo === null);
            if (regular) {
              await tx.productPrice.update({
                where: { id: regular.id },
                data: { unitPrice, validFrom: dayOf(input.validFrom) },
              });
            } else {
              await tx.productPrice.create({
                data: {
                  id: newId(),
                  organizationId: currentOrganizationId(),
                  priceListId: id,
                  productId,
                  unitPrice,
                  validFrom: dayOf(input.validFrom),
                },
              });
            }
          } else {
            try {
              await this.catalog.assertPrice(tx, product, id, input.validFrom, validTo, null);
            } catch (error) {
              if (!(error instanceof AppError)) throw error;
              skipped += 1;
              continue;
            }
            await tx.productPrice.create({
              data: {
                id: newId(),
                organizationId: currentOrganizationId(),
                priceListId: id,
                productId,
                unitPrice,
                validFrom: dayOf(input.validFrom),
                validTo: dayOf(validTo),
              },
            });
          }
          updated += 1;
        }
        await this.record(tx, 'catalog.price_list_bulk_changed', id, {
          sourcePriceListId: source.id,
          percent: input.percent,
          validFrom: input.validFrom,
          validTo,
          updated,
          skipped,
        });
        return { updated, skipped };
      },
      { timeoutMs: 60_000 },
    );
  }

  // ── Reglas de descuento ──────────────────────────────────────
  rules(): Promise<{ items: DiscountRuleDto[] }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const rows = await tx.discountRule.findMany({
        orderBy: [{ priority: 'desc' }, { name: 'asc' }],
      });
      const ids = (type: DiscountRule['scopeType']) =>
        rows.filter((r) => r.scopeType === type && r.scopeId).map((r) => r.scopeId as string);
      const [products, categories, lists, segments, parties, locale] = await Promise.all([
        tx.product.findMany({
          where: { id: { in: ids('product') } },
          select: { id: true, name: true },
        }),
        tx.productCategory.findMany({
          where: { id: { in: ids('category') } },
          select: { id: true, name: true },
        }),
        tx.priceList.findMany({
          where: { id: { in: ids('price_list') } },
          select: { id: true, name: true },
        }),
        tx.listValue.findMany({
          where: { id: { in: ids('segment') } },
          select: { id: true, label: true },
        }),
        this.parties.refs(tx, ctx, ids('party')),
        this.preferences.effective(tx, ctx.memberId).then((p) => p.locale),
      ]);
      const label = (r: DiscountRule): string | null => {
        switch (r.scopeType) {
          case 'all':
            return null;
          case 'product':
            return products.find((x) => x.id === r.scopeId)?.name ?? null;
          case 'category': {
            const c = categories.find((x) => x.id === r.scopeId);
            return c ? labelOf(c.name, locale) : null;
          }
          case 'price_list':
            return lists.find((x) => x.id === r.scopeId)?.name ?? null;
          case 'segment': {
            const s = segments.find((x) => x.id === r.scopeId);
            return s ? labelOf(s.label, locale) : null;
          }
          case 'party':
            return parties.get(r.scopeId ?? '')?.name ?? null;
        }
      };
      return { items: rows.map((r) => this.ruleDto(r, label(r))) };
    });
  }

  createRule(input: CreateDiscountRule): Promise<{ id: string }> {
    return this.tenantDb.run(async (tx) => {
      const scopeId = input.scopeType === 'all' ? null : (input.scopeId ?? null);
      await this.assertRule(
        tx,
        input.scopeType,
        scopeId,
        input.discountType,
        input.value,
        input.validFrom ?? null,
        input.validTo ?? null,
      );
      const id = newId();
      await tx.discountRule.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          name: input.name,
          scopeType: input.scopeType,
          scopeId,
          discountType: input.discountType,
          value: new Prisma.Decimal(input.value),
          maxWithoutApprovalPct: input.maxWithoutApprovalPct
            ? new Prisma.Decimal(input.maxWithoutApprovalPct)
            : null,
          validFrom: input.validFrom ? dayOf(input.validFrom) : null,
          validTo: input.validTo ? dayOf(input.validTo) : null,
          priority: input.priority ?? 0,
          isStackable: input.isStackable ?? false,
          isActive: input.isActive ?? true,
        },
      });
      await this.audit.record(tx, {
        category: 'data',
        action: 'catalog.discount_rule_created',
        entityType: 'discount_rule',
        entityId: id,
        context: { name: input.name },
      });
      return { id };
    });
  }

  updateRule(id: string, { version, ...input }: UpdateDiscountRule): Promise<void> {
    return this.tenantDb.run(async (tx) => {
      const r = await tx.discountRule.findFirst({ where: { id } });
      if (!r) throw new AppError(ErrorCode.notFound);
      if (r.version !== version) throw new AppError(ErrorCode.versionConflict);
      const scopeType = input.scopeType ?? r.scopeType;
      const scopeId =
        scopeType === 'all' ? null : input.scopeId === undefined ? r.scopeId : input.scopeId;
      const discountType = input.discountType ?? r.discountType;
      const value = input.value ?? r.value.toFixed(4);
      const validFrom = input.validFrom === undefined ? isoDay(r.validFrom) : input.validFrom;
      const validTo = input.validTo === undefined ? isoDay(r.validTo) : input.validTo;
      await this.assertRule(tx, scopeType, scopeId, discountType, value, validFrom, validTo);
      await tx.discountRule.update({
        where: { id },
        data: {
          ...(input.name ? { name: input.name } : {}),
          scopeType,
          scopeId,
          discountType,
          value: new Prisma.Decimal(value),
          ...(input.maxWithoutApprovalPct !== undefined
            ? {
                maxWithoutApprovalPct:
                  input.maxWithoutApprovalPct === null
                    ? null
                    : new Prisma.Decimal(input.maxWithoutApprovalPct),
              }
            : {}),
          validFrom: validFrom ? dayOf(validFrom) : null,
          validTo: validTo ? dayOf(validTo) : null,
          ...(input.priority !== undefined ? { priority: input.priority } : {}),
          ...(input.isStackable !== undefined ? { isStackable: input.isStackable } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          version: { increment: 1 },
        },
      });
      await this.audit.record(tx, {
        category: 'data',
        action: 'catalog.discount_rule_updated',
        entityType: 'discount_rule',
        entityId: id,
        changes: diff<Fields>(
          {
            name: r.name,
            scopeType: r.scopeType,
            scopeId: r.scopeId,
            discountType: r.discountType,
            value: r.value.toFixed(4),
            isActive: r.isActive,
          },
          {
            name: input.name ?? r.name,
            scopeType,
            scopeId,
            discountType,
            value,
            isActive: input.isActive ?? r.isActive,
          },
        ) as Prisma.InputJsonObject,
      });
    });
  }

  /** Una regla usada en propuestas no se elimina: se desactiva. */
  deleteRule(id: string): Promise<void> {
    return this.tenantDb.run(async (tx) => {
      const r = await tx.discountRule.findFirst({ where: { id } });
      if (!r) throw new AppError(ErrorCode.notFound);
      if ((await tx.proposalLine.count({ where: { discountRuleId: id } })) > 0)
        throw conflict('id', 'in_use');
      await tx.discountRule.delete({ where: { id } });
      await this.audit.record(tx, {
        category: 'data',
        action: 'catalog.discount_rule_deleted',
        entityType: 'discount_rule',
        entityId: id,
        context: { name: r.name },
      });
    });
  }

  // ── Internos ─────────────────────────────────────────────────
  private ruleDto(r: DiscountRule, scopeLabel: string | null): DiscountRuleDto {
    return {
      id: r.id,
      name: r.name,
      scopeType: r.scopeType,
      scopeId: r.scopeId,
      scopeLabel,
      discountType: r.discountType,
      value: r.value.toFixed(r.discountType === 'percent' ? 2 : 4),
      maxWithoutApprovalPct: r.maxWithoutApprovalPct?.toFixed(2) ?? null,
      validFrom: isoDay(r.validFrom),
      validTo: isoDay(r.validTo),
      priority: r.priority,
      isStackable: r.isStackable,
      isActive: r.isActive,
      version: r.version,
    };
  }

  private async assertRule(
    tx: Tx,
    scopeType: DiscountRule['scopeType'],
    scopeId: string | null,
    discountType: DiscountRule['discountType'],
    value: string,
    validFrom: string | null,
    validTo: string | null,
  ): Promise<void> {
    this.assertValidity(validFrom, validTo);
    if (discountType === 'percent' && Number(value) > 100)
      throw invalid('value', 'invalid_percent');
    if (scopeType === 'all') return;
    if (!scopeId) throw invalid('scopeId', 'required');
    const found =
      scopeType === 'product'
        ? await tx.product.count({ where: { id: scopeId } })
        : scopeType === 'category'
          ? await tx.productCategory.count({ where: { id: scopeId } })
          : scopeType === 'price_list'
            ? await tx.priceList.count({ where: { id: scopeId } })
            : scopeType === 'segment'
              ? await tx.listValue.count({ where: { id: scopeId, listKey: 'segment' } })
              : await tx.party.count({ where: { id: scopeId, deletedAt: null } });
    if (found === 0) throw invalid('scopeId', 'not_found');
  }

  private assertValidity(from: string | null, to: string | null): void {
    if (from && to && to < from) throw invalid('validTo', 'before_start');
  }

  /** La moneda base o una habilitada. */
  private async assertCurrency(tx: Tx, currency: string): Promise<void> {
    const { baseCurrency } = await tx.orgSettings.findFirstOrThrow({
      select: { baseCurrency: true },
    });
    if (currency === baseCurrency) return;
    const enabled = await tx.currencySetting.count({ where: { currency, isEnabled: true } });
    if (enabled === 0) throw invalid('currency', 'not_enabled');
  }

  private async clearDefault(tx: Tx, currency: string): Promise<void> {
    await tx.priceList.updateMany({
      where: { currency, isDefault: true },
      data: { isDefault: false, version: { increment: 1 } },
    });
  }

  private async load(tx: Tx, id: string, path = 'id') {
    const l = await tx.priceList.findFirst({ where: { id } });
    if (!l) throw path === 'id' ? new AppError(ErrorCode.notFound) : invalid(path, 'not_found');
    return l;
  }

  private async record(tx: Tx, action: string, id: string, context: Fields): Promise<void> {
    await this.audit.record(tx, {
      category: 'data',
      action,
      entityType: 'price_list',
      entityId: id,
      context: context as Prisma.InputJsonObject,
    });
    await this.outbox.record(tx, {
      eventType: DomainEventType.catalogChanged,
      entityType: 'price_list',
      entityId: id,
      payload: { action },
    });
  }
}
