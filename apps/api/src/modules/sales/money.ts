import { Prisma } from '@crm/db';
import type { Tx } from '../../core/db/prisma.service';

const Decimal = Prisma.Decimal;
type Decimal = Prisma.Decimal;
const DAY_MS = 24 * 60 * 60 * 1000;
/** V04: una tasa más vieja se usa, con advertencia. */
export const STALE_RATE_DAYS = 31;

export interface Valuation {
  /** Importe en moneda base; null si no hay importe o no hay tasa. */
  value: Decimal | null;
  rate: Decimal | null;
  missingRate: boolean;
  staleRate: boolean;
}

/**
 * Tasas de cambio a una fecha (`R-MON`, D09): para cada moneda, la más reciente no posterior a la
 * fecha. Nunca se asume 1:1 salvo para la moneda base.
 */
export class RateTable {
  constructor(
    readonly baseCurrency: string | null,
    private readonly rates: Map<string, { rate: Decimal; date: Date }>,
    private readonly asOf: Date,
  ) {}

  value(amount: Decimal | string | null, currency: string | null): Valuation {
    if (amount === null || currency === null) {
      return { value: null, rate: null, missingRate: false, staleRate: false };
    }
    const quantity = new Decimal(amount);
    if (currency === this.baseCurrency) {
      return { value: quantity, rate: new Decimal(1), missingRate: false, staleRate: false };
    }
    const found = this.baseCurrency ? this.rates.get(currency) : undefined;
    if (!found) return { value: null, rate: null, missingRate: true, staleRate: false };
    return {
      value: quantity.mul(found.rate).toDecimalPlaces(2),
      rate: found.rate,
      missingRate: false,
      staleRate: this.asOf.getTime() - found.date.getTime() > STALE_RATE_DAYS * DAY_MS,
    };
  }
}

/** Fecha (AAAA-MM-DD) como instante UTC, igual que las columnas `date`. */
export const dayDate = (day: string): Date => new Date(`${day}T00:00:00Z`);

export async function rateTable(tx: Tx, day: string): Promise<RateTable> {
  const asOf = dayDate(day);
  const [settings, rows] = await Promise.all([
    tx.orgSettings.findFirstOrThrow({ select: { baseCurrency: true } }),
    tx.$queryRaw<{ currency: string; rate_to_base: Decimal; rate_date: Date }[]>`
      SELECT DISTINCT ON (currency) currency, rate_to_base, rate_date
        FROM exchange_rate
       WHERE rate_date <= ${asOf}::date
       ORDER BY currency, rate_date DESC`,
  ]);
  return new RateTable(
    settings.baseCurrency,
    new Map(
      rows.map((r) => [r.currency, { rate: new Decimal(r.rate_to_base), date: r.rate_date }]),
    ),
    asOf,
  );
}

/** Sumas de un conjunto de oportunidades abiertas valuadas a una tabla de tasas. */
export function totals(
  rows: { amount: Decimal | null; currency: string | null; probability: number }[],
  rates: RateTable,
) {
  let amountBase = new Decimal(0);
  let weightedBase = new Decimal(0);
  let withoutAmount = 0;
  let withoutRate = 0;
  for (const r of rows) {
    if (r.amount === null) {
      withoutAmount += 1;
      continue;
    }
    const { value } = rates.value(r.amount, r.currency);
    if (value === null) {
      withoutRate += 1;
      continue;
    }
    amountBase = amountBase.add(value);
    weightedBase = weightedBase.add(value.mul(r.probability).div(100));
  }
  return {
    count: rows.length,
    amountBase: amountBase.toFixed(2),
    weightedBase: weightedBase.toFixed(2),
    withoutAmount,
    withoutRate,
  };
}
