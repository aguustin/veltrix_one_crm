import { Injectable } from '@nestjs/common';
import { ErrorCode, type Quote } from '@crm/contracts';
import type { Prisma, Product } from '@crm/db';
import {
  bundleUnitPrice,
  componentQuantity,
  lineTotals,
  priceOn,
  resolvePriceList,
  suggestDiscount,
  type DiscountRuleInput,
  type PriceCandidate,
  type PriceListCandidate,
} from '@crm/shared/commerce';
import type { Tx } from '../../core/db/prisma.service';
import { AppError } from '../../core/errors/app-error';
import { richTextToPlain, type RichTextNode } from '@crm/contracts';

/** Fecha `date` de Postgres como AAAA-MM-DD. */
export const isoDay = (d: Date | null): string | null => (d ? d.toISOString().slice(0, 10) : null);
/** AAAA-MM-DD como instante UTC, igual que las columnas `date`. */
export const dayOf = (day: string): Date => new Date(`${day}T00:00:00Z`);

export interface PricingCustomer {
  partyId: string;
  segmentId: string | null;
}

/** Datos del catálogo que necesita la resolución de precio de una propuesta (una vez por pedido). */
export interface PricingSnapshot {
  day: string;
  lists: PriceListCandidate[];
  rules: DiscountRuleInput[];
  /** Ancestros de cada categoría, empezando por ella misma. */
  categoryChain: Map<string, string[]>;
}

/**
 * Resolución de precio (docs/modelo-datos.md §3.7): lee del catálogo y delega las decisiones en el
 * dominio puro (`@crm/shared/commerce`).
 */
@Injectable()
export class Pricing {
  async snapshot(tx: Tx, day: string): Promise<PricingSnapshot> {
    const [lists, rules, categories] = await Promise.all([
      tx.priceList.findMany({ include: { assignments: true } }),
      tx.discountRule.findMany({ where: { isActive: true } }),
      tx.productCategory.findMany({ select: { id: true, parentId: true } }),
    ]);
    const parent = new Map(categories.map((c) => [c.id, c.parentId]));
    const categoryChain = new Map<string, string[]>();
    for (const c of categories) {
      const chain: string[] = [];
      let at: string | null | undefined = c.id;
      while (at && !chain.includes(at)) {
        chain.push(at);
        at = parent.get(at);
      }
      categoryChain.set(c.id, chain);
    }
    return {
      day,
      lists: lists.map((l) => ({
        id: l.id,
        currency: l.currency,
        isDefault: l.isDefault,
        isActive: l.isActive,
        validFrom: isoDay(l.validFrom),
        validTo: isoDay(l.validTo),
        partyIds: l.assignments.flatMap((a) => (a.partyId ? [a.partyId] : [])),
        segmentIds: l.assignments.flatMap((a) => (a.segmentId ? [a.segmentId] : [])),
      })),
      rules: rules.map((r) => ({
        id: r.id,
        scopeType: r.scopeType,
        scopeId: r.scopeId,
        discountType: r.discountType,
        value: r.value.toFixed(4),
        maxWithoutApprovalPct: r.maxWithoutApprovalPct?.toFixed(2) ?? null,
        validFrom: isoDay(r.validFrom),
        validTo: isoDay(r.validTo),
        priority: r.priority,
        isStackable: r.isStackable,
        isActive: r.isActive,
      })),
      categoryChain,
    };
  }

  /** Lista que corresponde al cliente: la suya › la de su segmento › la predeterminada. */
  listFor(snapshot: PricingSnapshot, customer: PricingCustomer, currency: string): string | null {
    return resolvePriceList(snapshot.lists, customer, currency, snapshot.day)?.id ?? null;
  }

  /** Precios vigentes hoy de varios productos en una lista. */
  async prices(
    tx: Tx,
    priceListId: string | null,
    productIds: string[],
    day: string,
  ): Promise<Map<string, string>> {
    if (!priceListId || productIds.length === 0) return new Map();
    const rows = await tx.productPrice.findMany({
      where: { priceListId, productId: { in: [...new Set(productIds)] } },
    });
    const byProduct = new Map<string, PriceCandidate[]>();
    for (const r of rows) {
      const list = byProduct.get(r.productId) ?? [];
      list.push({
        unitPrice: r.unitPrice.toFixed(4),
        validFrom: isoDay(r.validFrom) as string,
        validTo: isoDay(r.validTo),
      });
      byProduct.set(r.productId, list);
    }
    const out = new Map<string, string>();
    for (const [productId, candidates] of byProduct) {
      const price = priceOn(candidates, day);
      if (price) out.set(productId, price.unitPrice);
    }
    return out;
  }

  /** Precio de lista de un producto o paquete; null si no tiene precio vigente. */
  async listPrice(
    tx: Tx,
    product: Product & { items: { productId: string; quantity: Prisma.Decimal }[] },
    priceListId: string | null,
    day: string,
  ): Promise<{ unitPrice: string | null; components: Map<string, string | null> }> {
    const componentIds = product.items.map((i) => i.productId);
    const prices = await this.prices(tx, priceListId, [product.id, ...componentIds], day);
    const components = new Map(componentIds.map((id) => [id, prices.get(id) ?? null]));
    if (product.kind === 'bundle' && product.bundlePricing === 'sum_of_items') {
      const missing = [...components.values()].some((p) => p === null);
      return {
        unitPrice: missing
          ? null
          : bundleUnitPrice(
              product.items.map((i) => ({
                quantity: i.quantity.toFixed(4),
                unitPrice: components.get(i.productId) as string,
              })),
            ),
        components,
      };
    }
    return { unitPrice: prices.get(product.id) ?? null, components };
  }

  /** Precio sugerido para el editor (F04 paso 2). */
  async quote(
    tx: Tx,
    snapshot: PricingSnapshot,
    input: { productId: string; quantity: string; priceListId: string | null },
    customer: PricingCustomer,
    decimals: number,
    locale: string,
  ): Promise<Quote> {
    const product = await tx.product.findFirst({
      where: { id: input.productId },
      include: {
        items: { orderBy: { sort: 'asc' }, include: { product: true } },
        unit: { select: { label: true } },
      },
    });
    if (!product) throw new AppError(ErrorCode.notFound);
    if (!product.isActive) {
      throw new AppError(ErrorCode.conflict, undefined, [{ path: 'productId', code: 'inactive' }]);
    }
    const { unitPrice, components } = await this.listPrice(
      tx,
      product,
      input.priceListId,
      snapshot.day,
    );
    const subtotal = lineTotals(
      { lineType: 'product', quantity: input.quantity, unitPrice: unitPrice ?? '0' },
      decimals,
    ).subtotal;
    const suggestion = suggestDiscount(
      snapshot.rules,
      {
        day: snapshot.day,
        productId: product.id,
        categoryIds: product.categoryId
          ? (snapshot.categoryChain.get(product.categoryId) ?? [])
          : [],
        priceListId: input.priceListId,
        partyId: customer.partyId,
        segmentId: customer.segmentId,
      },
      subtotal,
      decimals,
    );
    return {
      productId: product.id,
      kind: product.kind,
      name: productName(product, locale),
      description: product.description
        ? richTextToPlain(product.description as unknown as RichTextNode) || null
        : null,
      unitLabel: product.unit ? labelOf(product.unit.label, locale) : null,
      recurrence: product.recurrence,
      listUnitPrice: unitPrice,
      discount: suggestion.discount,
      discountRuleId: suggestion.ruleId,
      maxWithoutApprovalPct: suggestion.maxWithoutApprovalPct,
      components: product.items.map((i) => ({
        productId: i.productId,
        name: productName(i.product, locale),
        quantity: componentQuantity(input.quantity, i.quantity.toFixed(4)),
        unitPrice: components.get(i.productId) ?? null,
      })),
    };
  }
}

export function productName(p: Pick<Product, 'name' | 'nameI18n'>, locale: string): string {
  const i18n = p.nameI18n as { en?: string } | null;
  return locale.startsWith('en') && i18n?.en ? i18n.en : p.name;
}

export function labelOf(label: unknown, locale: string): string {
  const l = label as { es: string; en?: string };
  return locale.startsWith('en') && l.en ? l.en : l.es;
}
