'use client';

import {
  type LeadRow,
  type NextActionDto,
  type OpportunityRiskDto,
  type SuggestionEntity,
  DISMISS_DAYS,
} from '@crm/contracts';
import { Badge, Banner, Button, IconButton, Tip, toast } from '@crm/ui';
import { Lightbulb, ShieldAlert, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { TypeIcon } from '@/components/activities/bits';
import { useActivityUi } from '@/components/activities/ui-context';
import { useSession } from '@/components/session';
import { useDismissSuggestion, useNextActions } from '@/lib/intelligence';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';

const PRIORITY_TONE = { high: 'danger', medium: 'warn', low: 'neutral' } as const;

type Scored = Pick<LeadRow, 'score' | 'priority' | 'scoreReasons'>;

/** Prioridad del lead con su puntuación; los motivos, al pasar el cursor. */
export function PriorityBadge({ lead }: { lead: Scored }) {
  const t = useTranslations('intelligence');
  if (lead.priority === null || lead.score === null) return null;
  return (
    <Tip label={<ScoreReasonList lead={lead} compact />}>
      <span tabIndex={0} className="inline-flex rounded-sm">
        <Badge tone={PRIORITY_TONE[lead.priority]}>
          {t('priorityScore', { priority: t(`priority.${lead.priority}`), score: lead.score })}
        </Badge>
      </span>
    </Tip>
  );
}

function ScoreReasonList({ lead, compact = false }: { lead: Scored; compact?: boolean }) {
  const t = useTranslations('intelligence');
  return (
    <ul className={compact ? 'space-y-0.5' : 'text-ink-2 space-y-1 text-sm'}>
      {lead.scoreReasons.map((r) => (
        <li key={r.key} className="flex justify-between gap-3">
          <span>{t(`scoreReasons.${r.key}`)}</span>
          <span className="tabular-nums">{r.points > 0 ? `+${r.points}` : r.points}</span>
        </li>
      ))}
    </ul>
  );
}

/** Panel de la ficha del lead: prioridad, puntuación y por qué. */
export function LeadScore({ lead }: { lead: Scored }) {
  const t = useTranslations('intelligence');
  if (lead.priority === null || lead.score === null) return null;
  return (
    <section aria-label={t('scoreTitle')} className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-ink-2 text-xs font-medium">{t('scoreTitle')}</h3>
        <Badge tone={PRIORITY_TONE[lead.priority]}>
          {t('priorityScore', { priority: t(`priority.${lead.priority}`), score: lead.score })}
        </Badge>
      </div>
      <ScoreReasonList lead={lead} />
      <p className="text-ink-3 text-xs">{t('scoreHelp')}</p>
    </section>
  );
}

/** Insignia de los listados y del tablero. */
export function RiskBadge({ risk }: { risk: OpportunityRiskDto }) {
  const t = useTranslations('intelligence');
  if (!risk.atRisk) return null;
  return (
    <Tip label={<RiskReasonList risk={risk} />}>
      <span tabIndex={0} className="inline-flex rounded-sm">
        <Badge tone="danger" icon={ShieldAlert}>
          {t('risk.badge')}
        </Badge>
      </span>
    </Tip>
  );
}

function RiskReasonList({ risk }: { risk: OpportunityRiskDto }) {
  const t = useTranslations('intelligence');
  return (
    <ul className="list-disc space-y-0.5 ps-4">
      {risk.reasons.map((r) => (
        <li key={r.key}>{t(`risk.reasons.${r.key}`, r.params)}</li>
      ))}
    </ul>
  );
}

/** Aviso de la ficha de la oportunidad. */
export function RiskBanner({ risk }: { risk: OpportunityRiskDto }) {
  const t = useTranslations('intelligence');
  const format = useFormat();
  if (!risk.atRisk) return null;
  return (
    <Banner tone="warn">
      <p className="font-medium">
        {risk.since ? t('risk.bannerSince', { date: format.date(risk.since) }) : t('risk.banner')}
      </p>
      <RiskReasonList risk={risk} />
    </Banner>
  );
}

/**
 * Próxima acción sugerida (E18). Aceptar abre el alta de la actividad ya completada; nada se crea
 * sin confirmación. Descartar la oculta a todos por unos días, o hasta que cambie el contexto.
 */
export function NextActions({
  entity,
  id,
  version,
  canEdit,
}: {
  entity: SuggestionEntity;
  id: string;
  version: string;
  canEdit: boolean;
}) {
  const t = useTranslations('intelligence');
  const tTypes = useTranslations('activities.types');
  const { can } = useSession();
  const ui = useActivityUi();
  const { showError } = useErrors();
  const query = useNextActions(entity, id, version);
  const dismiss = useDismissSuggestion();
  const items = query.data?.items ?? [];
  if (items.length === 0) return null;
  const canCreate = can('activities.create');

  const accept = (s: NextActionDto) =>
    ui.create({
      type: s.activityType,
      logged: false,
      subject: t(`subjects.${s.action}`, s.params),
    });

  return (
    <section
      aria-label={t('next.title')}
      className="border-line-strong mb-4 rounded-md border px-3 py-2"
    >
      <h2 className="text-ink-2 mb-1 flex items-center gap-1.5 text-xs font-medium">
        <Lightbulb size={14} strokeWidth={1.5} aria-hidden />
        {t('next.title')}
      </h2>
      <ul className="divide-line divide-y">
        {items.map((s) => (
          <li key={s.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
            <TypeIcon type={s.activityType} />
            <div className="min-w-0 flex-1 text-sm">
              <p>{t(`next.actions.${s.action}`, s.params)}</p>
              {s.fromHistory ? (
                <p className="text-ink-3 text-xs">
                  {t('next.fromHistory', {
                    type: tTypes(s.activityType),
                    cases: Number(s.params.cases ?? 0),
                  })}
                </p>
              ) : null}
            </div>
            {canCreate ? (
              <Button size="sm" onClick={() => accept(s)}>
                {t('next.accept', { type: tTypes(s.activityType) })}
              </Button>
            ) : null}
            {canEdit ? (
              <IconButton
                size="sm"
                icon={X}
                label={t('next.dismiss')}
                disabled={dismiss.isPending}
                onClick={() =>
                  dismiss.mutate(
                    { entity, id, key: s.key },
                    {
                      onSuccess: () =>
                        toast({ title: t('next.dismissed', { days: DISMISS_DAYS }) }),
                      onError: showError,
                    },
                  )
                }
              />
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
