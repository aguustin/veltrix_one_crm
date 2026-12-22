/** Mediana (V02): la medida principal de los tiempos. */
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] as number)
    : Math.round(((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2);
}

export interface FlowStage {
  id: string;
  sort: number;
  category: string;
}
export interface FlowTransition {
  opportunityId: string;
  fromStageId: string | null;
  toStageId: string;
  changedAt: Date;
  secondsInPreviousStage: number | null;
}
export interface StageFlow {
  /** K15: entradas a la etapa en el período y, de ésas, las que avanzaron después. */
  entered: number;
  advanced: number;
  /** K14: cada salida de la etapa en el período es una permanencia. */
  stays: number;
  medianSeconds: number | null;
  averageSeconds: number | null;
}

/**
 * K14 y K15 de una etapa (docs/indicadores.md). `history` son las transiciones de un único pipeline
 * desde el inicio del período en adelante, en orden cronológico. Saltar etapas cuenta como avance.
 */
export function stageFlow(
  stage: FlowStage,
  stages: FlowStage[],
  history: FlowTransition[],
  start: Date,
  end: Date,
): StageFlow {
  const sortOf = new Map(stages.map((s) => [s.id, s]));
  const inPeriod = (d: Date) => d >= start && d < end;
  const byOpportunity = new Map<string, FlowTransition[]>();
  for (const h of history) {
    const rows = byOpportunity.get(h.opportunityId);
    if (rows) rows.push(h);
    else byOpportunity.set(h.opportunityId, [h]);
  }
  let entered = 0;
  let advanced = 0;
  for (const rows of byOpportunity.values()) {
    rows.forEach((h, i) => {
      if (h.toStageId !== stage.id || !inPeriod(h.changedAt)) return;
      entered += 1;
      const later = rows.slice(i + 1).some((n) => {
        const next = sortOf.get(n.toStageId);
        return (
          next !== undefined &&
          (next.category === 'won' || (next.category === 'open' && next.sort > stage.sort))
        );
      });
      if (later) advanced += 1;
    });
  }
  const stays = history
    .filter(
      (h) =>
        h.fromStageId === stage.id && inPeriod(h.changedAt) && h.secondsInPreviousStage !== null,
    )
    .map((h) => h.secondsInPreviousStage as number);
  return {
    entered,
    advanced,
    stays: stays.length,
    medianSeconds: median(stays),
    averageSeconds:
      stays.length > 0 ? Math.round(stays.reduce((a, b) => a + b, 0) / stays.length) : null,
  };
}
