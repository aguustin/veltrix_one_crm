import Decimal from 'decimal.js';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  bundleUnitPrice,
  componentQuantity,
  currencyDecimals,
  priceOn,
  proposalTotals,
  resolvePriceList,
  suggestDiscount,
  type DiscountRuleInput,
  type LineInput,
} from './commerce';

// Criterio de E6: totales cubiertos por pruebas de propiedades (redondeo por moneda, descuentos
// combinados, paquetes).

const CURRENCIES = ['ARS', 'USD', 'EUR', 'JPY', 'CLP', 'KWD'];
const decimalsOf = (s: string) => (s.includes('.') ? (s.split('.')[1] as string).length : 0);
const dec = (s: string) => new Decimal(s);

const amount = (max: number, scale: number) =>
  fc
    .integer({ min: 0, max: max * 10 ** scale })
    .map((n) => new Decimal(n).div(10 ** scale).toFixed(scale));
const positive = (max: number, scale: number) =>
  fc
    .integer({ min: 1, max: max * 10 ** scale })
    .map((n) => new Decimal(n).div(10 ** scale).toFixed(scale));
const discount = fc.option(
  fc.oneof(
    amount(100, 2).map((value) => ({ type: 'percent' as const, value })),
    amount(1_000_000, 2).map((value) => ({ type: 'amount' as const, value })),
  ),
  { nil: null },
);
const line: fc.Arbitrary<LineInput> = fc.record({
  lineType: fc.constantFrom('product', 'bundle', 'bundle_component', 'custom'),
  quantity: positive(10_000, 4),
  unitPrice: amount(1_000_000, 4),
  discount,
});
const scenario = fc.record({
  lines: fc.array(line, { maxLength: 30 }),
  global: discount,
  currency: fc.constantFrom(...CURRENCIES),
});

describe('totales de propuesta', () => {
  it('cierran: total = subtotal − descuentos = Σ líneas − global', () => {
    fc.assert(
      fc.property(scenario, ({ lines, global, currency }) => {
        const t = proposalTotals(lines, global, currency);
        expect(dec(t.subtotal).sub(t.discountTotal).eq(t.total)).toBe(true);
        expect(dec(t.lineDiscounts).add(t.globalDiscount).eq(t.discountTotal)).toBe(true);
        const net = lines.reduce(
          (sum, l, i) => (l.lineType === 'bundle_component' ? sum : sum.add(t.lines[i]!.total)),
          new Decimal(0),
        );
        expect(net.sub(t.globalDiscount).eq(t.total)).toBe(true);
      }),
    );
  });

  it('redondean a los decimales de la moneda (máximo 2)', () => {
    fc.assert(
      fc.property(scenario, ({ lines, global, currency }) => {
        const t = proposalTotals(lines, global, currency);
        const d = currencyDecimals(currency);
        for (const v of [
          t.subtotal,
          t.discountTotal,
          t.total,
          ...t.lines.flatMap((l) => [l.subtotal, l.total, l.discount]),
        ]) {
          expect(decimalsOf(v)).toBe(d);
        }
      }),
    );
    expect(currencyDecimals('JPY')).toBe(0);
    expect(currencyDecimals('ARS')).toBe(2);
    expect(currencyDecimals('KWD')).toBe(2);
  });

  it('nunca dan importes negativos ni descuentos mayores que lo descontado', () => {
    fc.assert(
      fc.property(scenario, ({ lines, global, currency }) => {
        const t = proposalTotals(lines, global, currency);
        expect(dec(t.total).gte(0)).toBe(true);
        expect(dec(t.total).lte(t.subtotal)).toBe(true);
        for (const l of t.lines) {
          expect(dec(l.discount).gte(0)).toBe(true);
          expect(dec(l.total).gte(0)).toBe(true);
          expect(dec(l.discount).lte(l.subtotal)).toBe(true);
        }
      }),
    );
  });

  it('no dependen del orden de las líneas', () => {
    fc.assert(
      fc.property(scenario, fc.integer(), ({ lines, global, currency }, seed) => {
        const shuffled = [...lines].sort((a, b) =>
          a.unitPrice + seed < b.unitPrice + seed ? -1 : 1,
        );
        const a = proposalTotals(lines, global, currency);
        const b = proposalTotals(shuffled, global, currency);
        expect([b.subtotal, b.discountTotal, b.total]).toEqual([
          a.subtotal,
          a.discountTotal,
          a.total,
        ]);
      }),
    );
  });

  it('los componentes de paquete no suman', () => {
    fc.assert(
      fc.property(scenario, line, ({ lines, global, currency }, extra) => {
        const component = { ...extra, lineType: 'bundle_component' as const };
        const a = proposalTotals(lines, global, currency);
        const b = proposalTotals([...lines, component], global, currency);
        expect([b.subtotal, b.discountTotal, b.total]).toEqual([
          a.subtotal,
          a.discountTotal,
          a.total,
        ]);
      }),
    );
  });

  it('100 % de descuento deja el total en cero; sin descuentos, total = subtotal', () => {
    fc.assert(
      fc.property(scenario, ({ lines, currency }) => {
        const none = proposalTotals(
          lines.map((l) => ({ ...l, discount: null })),
          null,
          currency,
        );
        expect(none.total).toBe(none.subtotal);
        const all = proposalTotals(lines, { type: 'percent', value: '100' }, currency);
        expect(dec(all.total).isZero()).toBe(true);
      }),
    );
  });

  it('casos conocidos', () => {
    const t = proposalTotals(
      [
        {
          lineType: 'product',
          quantity: '3',
          unitPrice: '10.005',
          discount: { type: 'percent', value: '10' },
        },
        { lineType: 'custom', quantity: '1', unitPrice: '0.335', discount: null },
      ],
      { type: 'amount', value: '1' },
      'USD',
    );
    // 3 × 10.005 = 30.015 → 30.02; −3.00 (10 %) = 27.02; + 0.34 = 27.36; −1 = 26.36
    expect(t).toMatchObject({
      subtotal: '30.36',
      lineDiscounts: '3.00',
      globalDiscount: '1.00',
      total: '26.36',
    });
    expect(
      proposalTotals(
        [{ lineType: 'product', quantity: '1', unitPrice: '1234.5', discount: null }],
        null,
        'JPY',
      ).total,
    ).toBe('1235');
  });
});

describe('paquetes', () => {
  it('suma de componentes = Σ cantidad × precio y escala con la cantidad del paquete', () => {
    const component = fc.record({ quantity: positive(100, 4), unitPrice: amount(100_000, 4) });
    fc.assert(
      fc.property(
        fc.array(component, { minLength: 1, maxLength: 10 }),
        positive(100, 0),
        (items, qty) => {
          const unit = bundleUnitPrice(items);
          const exact = items.reduce(
            (s, c) => s.add(dec(c.quantity).mul(c.unitPrice)),
            new Decimal(0),
          );
          expect(dec(unit).sub(exact).abs().lte('0.00005')).toBe(true);
          for (const c of items) {
            expect(dec(componentQuantity(qty, c.quantity)).eq(dec(qty).mul(c.quantity))).toBe(true);
          }
        },
      ),
    );
  });
});

describe('descuentos combinados', () => {
  const rule = (over: Partial<DiscountRuleInput>): DiscountRuleInput => ({
    id: 'r',
    scopeType: 'all',
    scopeId: null,
    discountType: 'percent',
    value: '10',
    maxWithoutApprovalPct: null,
    validFrom: null,
    validTo: null,
    priority: 0,
    isStackable: false,
    isActive: true,
    ...over,
  });
  const ctx = {
    day: '2026-12-18',
    productId: 'p',
    categoryIds: ['c1', 'c0'],
    priceListId: 'l',
    partyId: 'x',
    segmentId: 's',
  };

  it('los porcentajes acumulables se componen y nunca superan la suma ni el 100 %', () => {
    fc.assert(
      fc.property(fc.array(amount(100, 2), { minLength: 1, maxLength: 5 }), (values) => {
        const rules = values.map((value, i) =>
          rule({ id: `r${i}`, value, isStackable: true, priority: i }),
        );
        const s = suggestDiscount(rules, ctx, '100.00', 2);
        const pct = s.discount ? dec(s.discount.value) : new Decimal(0);
        const sum = values.reduce((a, v) => a.add(v), new Decimal(0));
        expect(pct.lte(Decimal.min(sum, 100))).toBe(true);
        expect(
          pct.gte(Decimal.max(...values.map((v) => dec(v))).toDecimalPlaces(4, Decimal.ROUND_DOWN)),
        ).toBe(true);
      }),
    );
  });

  it('una regla no acumulable de mayor prioridad gana sola; vencidas o de otro alcance no aplican', () => {
    const rules = [
      rule({ id: 'a', value: '5', priority: 1, isStackable: true }),
      rule({ id: 'b', value: '20', priority: 9 }),
      rule({ id: 'c', value: '50', priority: 99, validTo: '2026-01-01' }),
      rule({ id: 'd', value: '50', priority: 99, scopeType: 'product', scopeId: 'other' }),
      rule({
        id: 'e',
        value: '1',
        priority: 0,
        scopeType: 'category',
        scopeId: 'c0',
        maxWithoutApprovalPct: '15',
      }),
    ];
    const s = suggestDiscount(rules, ctx, '100.00', 2);
    expect(s).toEqual({
      discount: { type: 'percent', value: '20.0000' },
      ruleId: 'b',
      maxWithoutApprovalPct: '15',
    });
  });

  it('porcentaje + importe se convierte en importe sobre el subtotal', () => {
    const rules = [
      rule({ id: 'a', value: '10', priority: 2, isStackable: true }),
      rule({ id: 'b', discountType: 'amount', value: '5', priority: 1, isStackable: true }),
    ];
    expect(suggestDiscount(rules, ctx, '200.00', 2).discount).toEqual({
      type: 'amount',
      value: '25.0000',
    });
  });
});

describe('resolución de precio', () => {
  const list = (
    id: string,
    over: Partial<Parameters<typeof resolvePriceList>[0][number]> = {},
  ) => ({
    id,
    currency: 'USD',
    isDefault: false,
    isActive: true,
    validFrom: null,
    validTo: null,
    partyIds: [] as string[],
    segmentIds: [] as string[],
    ...over,
  });

  it('cliente › segmento › predeterminada de la moneda', () => {
    const lists = [
      list('def', { isDefault: true }),
      list('seg', { segmentIds: ['s'] }),
      list('cus', { partyIds: ['p'] }),
      list('eur', { currency: 'EUR', partyIds: ['p'] }),
    ];
    expect(resolvePriceList(lists, { partyId: 'p', segmentId: 's' }, 'USD', '2026-12-18')?.id).toBe(
      'cus',
    );
    expect(resolvePriceList(lists, { partyId: 'q', segmentId: 's' }, 'USD', '2026-12-18')?.id).toBe(
      'seg',
    );
    expect(
      resolvePriceList(lists, { partyId: 'q', segmentId: null }, 'USD', '2026-12-18')?.id,
    ).toBe('def');
    expect(
      resolvePriceList(lists, { partyId: 'q', segmentId: null }, 'ARS', '2026-12-18'),
    ).toBeNull();
    const expired = [
      list('cus', { partyIds: ['p'], validTo: '2026-01-01' }),
      list('def', { isDefault: true }),
    ];
    expect(
      resolvePriceList(expired, { partyId: 'p', segmentId: null }, 'USD', '2026-12-18')?.id,
    ).toBe('def');
  });

  it('D33: el temporal reemplaza al habitual en sus fechas', () => {
    const prices = [
      { unitPrice: '100', validFrom: '2026-01-01', validTo: null },
      { unitPrice: '80', validFrom: '2026-12-01', validTo: '2026-12-31' },
    ];
    expect(priceOn(prices, '2026-12-18')?.unitPrice).toBe('80');
    expect(priceOn(prices, '2026-12-31')?.unitPrice).toBe('80');
    expect(priceOn(prices, '2027-01-01')?.unitPrice).toBe('100');
    expect(priceOn(prices, '2025-12-31')).toBeNull();
  });
});
