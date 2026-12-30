import { z } from 'zod';

/**
 * E18: automatizaciones inteligentes (D36, decidido el 2026-12-30).
 * - Próxima acción sugerida, prioridad de leads y riesgo de oportunidades.
 * - Reglas y estadísticas propias de cada organización; el motivo siempre visible; ningún dato
 *   sale a terceros.
 * - El CRM sólo sugiere: el usuario acepta o descarta. Las reglas de E11 pueden reaccionar a
 *   `priority_changed` y `risk_flagged`.
 */

export const LeadPriority = z.enum(['high', 'medium', 'low']);
export type LeadPriority = z.infer<typeof LeadPriority>;

/** Motivos de la puntuación, en el orden en que se muestran. */
export const SCORE_REASONS = [
  'base',
  'source_converts_more',
  'source_converts_less',
  'has_email',
  'has_phone',
  'has_company',
  'contacted',
  'recent_interaction',
  'no_recent_interaction',
  'uncontacted',
  'next_activity',
] as const;
export type ScoreReason = (typeof SCORE_REASONS)[number];

export const ScoreReasonSchema = z.object({
  key: z.enum(SCORE_REASONS),
  points: z.number().int(),
});

export const LeadScoreSchema = z.object({
  score: z.number().int().min(0).max(100),
  priority: LeadPriority,
  reasons: z.array(ScoreReasonSchema),
  scoredAt: z.string(),
});
export type LeadScoreDto = z.infer<typeof LeadScoreSchema>;

export const RISK_REASONS = [
  'inactive',
  'close_date_passed',
  'slower_than_usual',
  'close_date_pushed',
  'amount_reduced',
] as const;
export type RiskReason = (typeof RISK_REASONS)[number];

/** `params` lleva los números del motivo (días, mediana, veces, porcentaje). */
export const RiskReasonSchema = z.object({
  key: z.enum(RISK_REASONS),
  params: z.record(z.union([z.number(), z.string()])).default({}),
});
export type RiskReasonDto = z.infer<typeof RiskReasonSchema>;

export const OpportunityRiskSchema = z.object({
  atRisk: z.boolean(),
  reasons: z.array(RiskReasonSchema),
  since: z.string().nullable(),
});
export type OpportunityRiskDto = z.infer<typeof OpportunityRiskSchema>;

// ── Umbrales de la organización ───────────────────────────────
export const INTELLIGENCE_DEFAULTS = {
  /** Días sin interacción para "sin actividad". */
  inactivityDays: 14,
  /** Veces la mediana de la etapa para "más lenta que lo habitual". */
  slowFactor: 1.5,
  /** Puntuación desde la que un lead es de prioridad alta. */
  highScore: 70,
  /** Puntuación por debajo de la cual es de prioridad baja. */
  lowScore: 40,
} as const;

/** Muestras mínimas para usar una estadística de la organización. */
export const MIN_SAMPLE = { sourceRate: 20, stageMedian: 10, activityMix: 10 } as const;

export const IntelligenceSettingsSchema = z
  .object({
    inactivityDays: z.number().int().min(3).max(90),
    slowFactor: z.number().min(1.1).max(5),
    highScore: z.number().int().min(1).max(100),
    lowScore: z.number().int().min(0).max(99),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.lowScore >= v.highScore)
      ctx.addIssue({ code: 'custom', path: ['lowScore'], params: { code: 'below_high' } });
  });
export type IntelligenceSettings = z.infer<typeof IntelligenceSettingsSchema>;

// ── Próxima acción ────────────────────────────────────────────
export const SuggestionEntity = z.enum(['lead', 'opportunity']);
export type SuggestionEntity = z.infer<typeof SuggestionEntity>;

export const NEXT_ACTIONS = [
  'first_contact',
  'schedule_follow_up',
  'reengage',
  'proposal_follow_up',
  'schedule_next',
] as const;

export const NextActionSchema = z.object({
  /** Incluye el contexto: al cambiar éste, la sugerencia descartada vuelve a aparecer. */
  key: z.string(),
  action: z.enum(NEXT_ACTIONS),
  activityType: z.enum(['call', 'meeting', 'email', 'task']),
  /** Datos para el texto: nombre de la propuesta, días, cantidad de casos de la estadística. */
  params: z.record(z.union([z.number(), z.string()])),
  /** La actividad sugerida sale de lo que hizo la organización en casos parecidos. */
  fromHistory: z.boolean(),
});
export type NextActionDto = z.infer<typeof NextActionSchema>;

export const NextActionListSchema = z.object({ items: z.array(NextActionSchema) });

export const NextActionQuerySchema = z.object({ entity: SuggestionEntity, id: z.string().uuid() });

export const DismissSuggestionSchema = z
  .object({ entity: SuggestionEntity, id: z.string().uuid(), key: z.string().min(1).max(200) })
  .strict();
export type DismissSuggestion = z.infer<typeof DismissSuggestionSchema>;

/** Una sugerencia descartada vuelve a aparecer después de este plazo. */
export const DISMISS_DAYS = 14;
