import {
  INTELLIGENCE_DEFAULTS,
  MIN_SAMPLE,
  type IntelligenceSettings,
  type LeadPriority,
  type RiskReasonDto,
  type ScoreReason,
} from '@crm/contracts';

/**
 * E18 (D36): cálculos puros, sin base de datos, para que el motivo de cada punto sea explicable.
 * Los valores de cada regla están acá y en docs/implementacion.md (E18).
 */

const DAY_MS = 86_400_000;
const days = (from: Date, to: Date) => Math.floor((to.getTime() - from.getTime()) / DAY_MS);

export const settingsOf = (raw: unknown): IntelligenceSettings => ({
  ...INTELLIGENCE_DEFAULTS,
  ...((raw ?? {}) as Partial<IntelligenceSettings>),
});

// ── Prioridad de leads ────────────────────────────────────────
export interface SourceRates {
  /** Tasa de conversión de los leads cerrados del último año (null: muestra insuficiente). */
  overall: number | null;
  bySource: Map<string | null, { converted: number; closed: number }>;
}

/** Suavizado hacia la tasa general: una fuente con pocos casos casi no mueve la puntuación. */
const SMOOTHING = 10;

export function sourcePoints(rates: SourceRates, sourceId: string | null): number {
  if (rates.overall === null) return 0;
  const s = rates.bySource.get(sourceId);
  if (!s) return 0;
  const rate = (s.converted + SMOOTHING * rates.overall) / (s.closed + SMOOTHING);
  const relative = (rate - rates.overall) / Math.max(rates.overall, 0.05);
  const points = Math.round(Math.max(-1, Math.min(1, relative)) * 20);
  return Math.abs(points) < 3 ? 0 : points;
}

export function toSourceRates(
  rows: { sourceId: string | null; converted: number; closed: number }[],
): SourceRates {
  const closed = rows.reduce((n, r) => n + r.closed, 0);
  const converted = rows.reduce((n, r) => n + r.converted, 0);
  return {
    overall: closed >= MIN_SAMPLE.sourceRate ? converted / closed : null,
    bySource: new Map(rows.map((r) => [r.sourceId, r])),
  };
}

export interface LeadFacts {
  sourceId: string | null;
  hasEmail: boolean;
  hasPhone: boolean;
  companyName: string | null;
  createdAt: Date;
  firstContactedAt: Date | null;
  lastInteractionAt: Date | null;
  nextActivityAt: Date | null;
}

export function scoreLead(
  lead: LeadFacts,
  rates: SourceRates,
  settings: IntelligenceSettings,
  now: Date,
): { score: number; priority: LeadPriority; reasons: { key: ScoreReason; points: number }[] } {
  const reasons: { key: ScoreReason; points: number }[] = [{ key: 'base', points: 40 }];
  const add = (key: ScoreReason, points: number) => points !== 0 && reasons.push({ key, points });

  const source = sourcePoints(rates, lead.sourceId);
  add(source > 0 ? 'source_converts_more' : 'source_converts_less', source);
  if (lead.hasEmail) add('has_email', 5);
  if (lead.hasPhone) add('has_phone', 5);
  if (lead.companyName) add('has_company', 5);
  if (lead.firstContactedAt) add('contacted', 10);
  const last = lead.lastInteractionAt ?? lead.createdAt;
  if (lead.lastInteractionAt && days(lead.lastInteractionAt, now) <= 7)
    add('recent_interaction', 10);
  else if (days(last, now) >= settings.inactivityDays) add('no_recent_interaction', -15);
  if (!lead.firstContactedAt && now.getTime() - lead.createdAt.getTime() > 3 * DAY_MS)
    add('uncontacted', -10);
  if (lead.nextActivityAt) add('next_activity', 5);

  const total = reasons.reduce((n, r) => n + r.points, 0);
  const score = Math.max(0, Math.min(100, total));
  const priority: LeadPriority =
    score >= settings.highScore ? 'high' : score < settings.lowScore ? 'low' : 'medium';
  return { score, priority, reasons };
}

// ── Riesgo de oportunidades ───────────────────────────────────
export interface OpportunityFacts {
  createdAt: Date;
  lastInteractionAt: Date | null;
  expectedCloseDate: Date | null;
  stageEnteredAt: Date;
  /** Mediana en segundos de la etapa actual (null: muestra insuficiente). */
  stageMedianSeconds: number | null;
  /** Veces que se postergó la fecha de cierre en los últimos 30 días. */
  closeDatePushes: number;
  /** Importe al comienzo de los últimos 30 días, si cambió en ese plazo. */
  amountBefore: number | null;
  amount: number | null;
}

export function assessRisk(
  o: OpportunityFacts,
  settings: IntelligenceSettings,
  now: Date,
): RiskReasonDto[] {
  const reasons: RiskReasonDto[] = [];
  const idle = days(o.lastInteractionAt ?? o.createdAt, now);
  if (idle >= settings.inactivityDays) reasons.push({ key: 'inactive', params: { days: idle } });

  const today = new Date(now.toISOString().slice(0, 10));
  if (o.expectedCloseDate && o.expectedCloseDate < today)
    reasons.push({ key: 'close_date_passed', params: { days: days(o.expectedCloseDate, today) } });

  if (o.stageMedianSeconds !== null && o.stageMedianSeconds > 0) {
    const inStage = (now.getTime() - o.stageEnteredAt.getTime()) / 1000;
    if (inStage > settings.slowFactor * o.stageMedianSeconds) {
      reasons.push({
        key: 'slower_than_usual',
        params: {
          days: Math.floor(inStage / 86_400),
          medianDays: Math.max(1, Math.round(o.stageMedianSeconds / 86_400)),
        },
      });
    }
  }

  if (o.closeDatePushes >= 2)
    reasons.push({ key: 'close_date_pushed', params: { times: o.closeDatePushes } });

  if (o.amountBefore !== null && o.amountBefore > 0 && o.amount !== null) {
    const drop = (o.amountBefore - o.amount) / o.amountBefore;
    if (drop >= 0.2)
      reasons.push({ key: 'amount_reduced', params: { percent: Math.round(drop * 100) } });
  }
  return reasons;
}
