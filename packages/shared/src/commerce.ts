import Decimal from 'decimal.js';

/**
 * Dominio puro de precios y totales de propuestas (docs/modelo-datos.md §3.7–3.8). Lo usan la API,
 * que persiste los totales, y el editor, que los muestra mientras se escribe: ambos redondean igual.
 *
 * - Sin impuestos (D42): todos los importes son netos.
 * - Importes como texto decimal: nunca pasan por `number`.
 * - Redondeo comercial (mitad hacia arriba) a los decimales de la moneda, con un máximo de 2 porque
 *   las columnas de importes tienen 2 decimales. Los precios unitarios conservan 4.
 */

const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
type Dec = InstanceType<typeof D>;
const ZERO = new D(0);
const HUNDRED = new D(100);

export type DiscountKind = 'percent' | 'amount';
export interface Discount {
  type: DiscountKind;
  /** Porcentaje (0–100) o importe que se descuenta una vez de la línea o del total. */
  value: string;
}

/** Decimales de la moneda según ISO 4217 (vía Intl), con un máximo de 2. */
export function currencyDecimals(currency: string): number {
  try {
    const digits = new Intl.NumberFormat('en', {
      style: 'currency',
      currency,
    }).resolvedOptions().maximumFractionDigits;
    return Math.min(digits ?? 2, 2);
  } catch {
    return 2;
  }
}

const money = (value: Dec, decimals: number): Dec => value.toDecimalPlaces(decimals);
const fixed = (value: Dec, decimals: number): string => value.toFixed(decimals);

/** Descuento de un importe, nunca mayor que el importe. */
function discountOf(base: Dec, discount: Discount | null | undefined, decimals: number): Dec {
  if (!discount) return ZERO;
  const value = new D(discount.value);
  if (value.lte(0) || base.lte(0)) return ZERO;
  const raw = discount.type === 'percent' ? base.mul(D.min(value, HUNDRED)).div(HUNDRED) : value;
  return D.min(money(raw, decimals), base);
}

// ── Totales ──────────────────────────────────────────────────

export type LineType = 'product' | 'bundle' | 'bundle_component' | 'custom';

export interface LineInput {
  lineType: LineType;
  quantity: string;
  unitPrice: string;
  discount?: Discount | null;
}

export interface LineTotals {
  /** Cantidad × precio, redondeado a la moneda. */
  subtotal: string;
  discount: string;
  total: string;
  /** Descuento efectivo de la línea en %, con 2 decimales. */
  discountPct: string;
}

export interface Totals {
  lines: LineTotals[];
  /** Suma de los subtotales de línea (sin componentes de paquete). */
  subtotal: string;
  /** Descuentos de línea + descuento global. */
  discountTotal: string;
  lineDiscounts: string;
  globalDiscount: string;
  /** Descuento global en % sobre la suma de las líneas ya descontadas. */
  globalDiscountPct: string;
  total: string;
}

/** Los componentes de paquete se muestran pero no suman: el precio está en la línea del paquete. */
export const countsInTotals = (line: { lineType: LineType }): boolean =>
  line.lineType !== 'bundle_component';

export function lineTotals(line: LineInput, decimals: number): LineTotals {
  const subtotal = money(new D(line.quantity).mul(new D(line.unitPrice)), decimals);
  const discount = countsInTotals(line) ? discountOf(subtotal, line.discount, decimals) : ZERO;
  const total = subtotal.sub(discount);
  return {
    subtotal: fixed(subtotal, decimals),
    discount: fixed(discount, decimals),
    total: fixed(total, decimals),
    discountPct: subtotal.isZero() ? '0.00' : discount.div(subtotal).mul(HUNDRED).toFixed(2),
  };
}

export function proposalTotals(
  lines: LineInput[],
  globalDiscount: Discount | null | undefined,
  currency: string,
): Totals {
  const decimals = currencyDecimals(currency);
  const computed = lines.map((l) => lineTotals(l, decimals));
  let subtotal = ZERO;
  let lineDiscounts = ZERO;
  let net = ZERO;
  lines.forEach((l, i) => {
    if (!countsInTotals(l)) return;
    const c = computed[i] as LineTotals;
    subtotal = subtotal.add(c.subtotal);
    lineDiscounts = lineDiscounts.add(c.discount);
    net = net.add(c.total);
  });
  const global = discountOf(net, globalDiscount, decimals);
  const total = net.sub(global);
  return {
    lines: computed,
    subtotal: fixed(subtotal, decimals),
    discountTotal: fixed(lineDiscounts.add(global), decimals),
    lineDiscounts: fixed(lineDiscounts, decimals),
    globalDiscount: fixed(global, decimals),
    globalDiscountPct: net.isZero() ? '0.00' : global.div(net).mul(HUNDRED).toFixed(2),
    total: fixed(total, decimals),
  };
}

/** Importe en moneda base con la tasa indicada (2 decimales). */
export function toBase(total: string, rate: string | null): string | null {
  return rate === null ? null : new D(total).mul(new D(rate)).toFixed(2);
}

// ── Paquetes ─────────────────────────────────────────────────

export interface BundleComponentInput {
  quantity: string;
  unitPrice: string;
}

/** Precio unitario de un paquete "suma de componentes": Σ cantidad × precio (4 decimales). */
export function bundleUnitPrice(components: BundleComponentInput[]): string {
  return components
    .reduce((sum, c) => sum.add(new D(c.quantity).mul(new D(c.unitPrice))), ZERO)
    .toDecimalPlaces(4)
    .toFixed(4);
}

/** Cantidad de un componente en la propuesta: la del paquete por la del componente. */
export const componentQuantity = (bundleQuantity: string, itemQuantity: string): string =>
  new D(bundleQuantity).mul(new D(itemQuantity)).toDecimalPlaces(4).toFixed(4);

// ── Resolución de precio ─────────────────────────────────────

export interface PriceListCandidate {
  id: string;
  currency: string;
  isDefault: boolean;
  isActive: boolean;
  validFrom: string | null;
  validTo: string | null;
  partyIds: string[];
  segmentIds: string[];
}

const within = (day: string, from: string | null, to: string | null): boolean =>
  (from === null || from <= day) && (to === null || day <= to);

/**
 * Lista de precios de un cliente para una moneda y fecha: la asignada al cliente › la de su
 * segmento › la predeterminada de la moneda. Entre varias del mismo nivel, la de id menor
 * (determinista; la aplicación evita asignar dos de la misma moneda al mismo cliente).
 */
export function resolvePriceList(
  lists: PriceListCandidate[],
  customer: { partyId: string; segmentId: string | null },
  currency: string,
  day: string,
): PriceListCandidate | null {
  const usable = lists
    .filter((l) => l.isActive && l.currency === currency && within(day, l.validFrom, l.validTo))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  return (
    usable.find((l) => l.partyIds.includes(customer.partyId)) ??
    (customer.segmentId
      ? usable.find((l) => l.segmentIds.includes(customer.segmentId as string))
      : undefined) ??
    usable.find((l) => l.isDefault) ??
    null
  );
}

export interface PriceCandidate {
  unitPrice: string;
  validFrom: string;
  /** null: precio habitual. */
  validTo: string | null;
}

/** D33: en sus fechas el precio temporal reemplaza al habitual. */
export function priceOn(prices: PriceCandidate[], day: string): PriceCandidate | null {
  const temporary = prices.find((p) => p.validTo !== null && within(day, p.validFrom, p.validTo));
  if (temporary) return temporary;
  return prices.find((p) => p.validTo === null && p.validFrom <= day) ?? null;
}

// ── Reglas de descuento ──────────────────────────────────────

export type DiscountScopeType = 'all' | 'product' | 'category' | 'price_list' | 'segment' | 'party';

export interface DiscountRuleInput {
  id: string;
  scopeType: DiscountScopeType;
  scopeId: string | null;
  discountType: DiscountKind;
  value: string;
  maxWithoutApprovalPct: string | null;
  validFrom: string | null;
  validTo: string | null;
  priority: number;
  isStackable: boolean;
  isActive: boolean;
}

export interface DiscountContext {
  day: string;
  productId: string | null;
  /** Categoría del producto y sus ancestros. */
  categoryIds: string[];
  priceListId: string | null;
  partyId: string;
  segmentId: string | null;
}

function inScope(rule: DiscountRuleInput, ctx: DiscountContext): boolean {
  switch (rule.scopeType) {
    case 'all':
      return true;
    case 'product':
      return rule.scopeId === ctx.productId;
    case 'category':
      return rule.scopeId !== null && ctx.categoryIds.includes(rule.scopeId);
    case 'price_list':
      return rule.scopeId === ctx.priceListId;
    case 'segment':
      return rule.scopeId === ctx.segmentId;
    case 'party':
      return rule.scopeId === ctx.partyId;
  }
}

/** Reglas vigentes que alcanzan la línea, de mayor a menor prioridad (empate: id). */
export function applicableRules(
  rules: DiscountRuleInput[],
  ctx: DiscountContext,
): DiscountRuleInput[] {
  return rules
    .filter((r) => r.isActive && within(ctx.day, r.validFrom, r.validTo) && inScope(r, ctx))
    .sort((a, b) => b.priority - a.priority || (a.id < b.id ? -1 : 1));
}

export interface SuggestedDiscount {
  discount: Discount | null;
  /** Regla de mayor prioridad aplicada. */
  ruleId: string | null;
  /** Máximo de descuento de línea sin aprobación; null si ninguna regla lo fija. */
  maxWithoutApprovalPct: string | null;
}

/**
 * Descuento sugerido para una línea. Se aplica la regla de mayor prioridad; si es acumulable, se
 * suman las siguientes acumulables hasta la primera que no lo es (que no se aplica). Los
 * porcentajes se componen (10 % + 10 % = 19 %); los importes se suman. Con ambos tipos, el
 * resultado es un importe calculado sobre `lineSubtotal`.
 */
export function suggestDiscount(
  rules: DiscountRuleInput[],
  ctx: DiscountContext,
  lineSubtotal: string,
  decimals: number,
): SuggestedDiscount {
  const applicable = applicableRules(rules, ctx);
  const max =
    applicable.find((r) => r.maxWithoutApprovalPct !== null)?.maxWithoutApprovalPct ?? null;
  const first = applicable[0];
  if (!first) return { discount: null, ruleId: null, maxWithoutApprovalPct: max };
  const stack = [first];
  if (first.isStackable) {
    for (const r of applicable.slice(1)) {
      if (!r.isStackable) break;
      stack.push(r);
    }
  }
  let keep = new D(1);
  let amount = ZERO;
  for (const r of stack) {
    if (r.discountType === 'percent')
      keep = keep.mul(HUNDRED.sub(D.min(new D(r.value), HUNDRED)).div(HUNDRED));
    else amount = amount.add(new D(r.value));
  }
  const pct = new D(1).sub(keep).mul(HUNDRED);
  let discount: Discount | null;
  if (amount.isZero()) {
    discount = pct.isZero() ? null : { type: 'percent', value: pct.toDecimalPlaces(4).toFixed(4) };
  } else if (pct.isZero()) {
    discount = { type: 'amount', value: amount.toDecimalPlaces(4).toFixed(4) };
  } else {
    const base = new D(lineSubtotal);
    const total = money(base.mul(pct).div(HUNDRED), decimals).add(amount);
    discount = { type: 'amount', value: D.min(total, base).toDecimalPlaces(4).toFixed(4) };
  }
  return { discount, ruleId: first.id, maxWithoutApprovalPct: max };
}

// ── Reglas de aprobación ─────────────────────────────────────

export interface ApprovalConditions {
  /** Algún descuento de línea mayor que este porcentaje. */
  lineDiscountPctAbove?: string | null;
  /** Descuento global mayor que este porcentaje. */
  globalDiscountPctAbove?: string | null;
  /** Total en moneda base mayor que este importe. */
  totalBaseAbove?: string | null;
  /** Contiene conceptos libres. */
  hasCustomLines?: boolean | null;
  /** Algún descuento de línea supera el máximo sin aprobación de sus reglas de descuento. */
  discountAboveRuleMax?: boolean | null;
}

export interface ApprovalFacts {
  maxLineDiscountPct: string;
  globalDiscountPct: string;
  /** null si no hay tasa para valuar el total. */
  totalBase: string | null;
  hasCustomLines: boolean;
  /** Ya descuenta a quien tiene `proposals.exceed_discount`. */
  discountAboveRuleMax: boolean;
}

export type ApprovalReason = keyof ApprovalConditions;

/** Condiciones de la regla que se cumplen (cualquiera alcanza para exigir aprobación). */
export function approvalReasons(
  conditions: ApprovalConditions,
  facts: ApprovalFacts,
): ApprovalReason[] {
  const reasons: ApprovalReason[] = [];
  const above = (value: string, limit: string | null | undefined) =>
    limit !== null && limit !== undefined && new D(value).gt(new D(limit));
  if (above(facts.maxLineDiscountPct, conditions.lineDiscountPctAbove))
    reasons.push('lineDiscountPctAbove');
  if (above(facts.globalDiscountPct, conditions.globalDiscountPctAbove))
    reasons.push('globalDiscountPctAbove');
  // Sin tasa no se puede descartar: se exige aprobación.
  if (
    conditions.totalBaseAbove !== null &&
    conditions.totalBaseAbove !== undefined &&
    (facts.totalBase === null || new D(facts.totalBase).gt(new D(conditions.totalBaseAbove)))
  ) {
    reasons.push('totalBaseAbove');
  }
  if (conditions.hasCustomLines && facts.hasCustomLines) reasons.push('hasCustomLines');
  if (conditions.discountAboveRuleMax && facts.discountAboveRuleMax)
    reasons.push('discountAboveRuleMax');
  return reasons;
}

/** Comparación de importes decimales en texto. */
export const decimalGt = (a: string, b: string): boolean => new D(a).gt(new D(b));
