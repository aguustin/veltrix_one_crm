'use client';

import type { ActivityRow, ActivityType, LeadRef, OpportunityRef } from '@crm/contracts';
import { localDate } from '@crm/shared/time';
import { Badge, Checkbox, cn } from '@crm/ui';
import {
  CheckSquare,
  Handshake,
  Mail,
  Phone,
  Repeat,
  Target,
  Users,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useCallback, type ReactNode } from 'react';
import { CustomerLink } from '@/components/customers/bits';
import { useListValues } from '@/components/customers/pickers';
import { shownAt } from '@/lib/activities';
import { useFormat } from '@/lib/use-format';
import { useLabel } from '@/lib/use-label';
import { useActivityUi, type PanelTab } from './ui-context';

export const TYPE_ICON: Record<ActivityType, LucideIcon> = {
  call: Phone,
  meeting: Users,
  email: Mail,
  task: CheckSquare,
};
/** Paleta categórica: el color acompaña al ícono y al texto, no los reemplaza. */
export const TYPE_COLOR: Record<ActivityType, string> = {
  call: 'blue',
  meeting: 'violet',
  email: 'cyan',
  task: 'olive',
};

export function TypeIcon({ type, size = 16 }: { type: ActivityType; size?: number }) {
  const t = useTranslations('activities.types');
  const Icon = TYPE_ICON[type];
  return (
    <span
      role="img"
      aria-label={t(type)}
      className="inline-grid shrink-0"
      style={{ color: `var(--cat-${TYPE_COLOR[type]})` }}
    >
      <Icon size={size} strokeWidth={1.75} aria-hidden />
    </span>
  );
}

/** Abre el panel sin salir de la pantalla. Con Ctrl o en otra pestaña es un enlace común. */
export function ActivityLink({
  id,
  tab,
  className,
  children,
}: {
  id: string;
  tab?: PanelTab;
  className?: string;
  children: ReactNode;
}) {
  const ui = useActivityUi();
  return (
    <Link
      href={`/activities/${id}`}
      prefetch={false}
      onClick={(e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey) return;
        e.preventDefault();
        ui.open(id, tab);
      }}
      className={cn('hover:text-accent-ink hover:underline', className)}
    >
      {children}
    </Link>
  );
}

/** Cuándo es: la hora, o la fecha si no es de hoy. Las de día completo no tienen hora. */
export function useActivityWhen() {
  const t = useTranslations('activities');
  const format = useFormat();
  return useCallback(
    (a: ActivityRow, { timeOnly = false } = {}): string => {
      const at = shownAt(a);
      if (!at) return t('undated');
      if (a.allDay && a.status !== 'completed')
        return timeOnly ? t('allDay') : format.day(localDate(new Date(at), a.timezone));
      return timeOnly ? format.time(at) : format.dateTime(at);
    },
    [t, format],
  );
}

export function StatusBadge({ activity }: { activity: ActivityRow }) {
  const t = useTranslations('activities');
  if (activity.overdue) return <Badge tone="danger">{t('overdue')}</Badge>;
  const tone = { planned: 'accent', completed: 'ok', cancelled: 'neutral' } as const;
  return <Badge tone={tone[activity.status]}>{t(`statuses.${activity.status}`)}</Badge>;
}

export function PriorityBadge({ activity }: { activity: ActivityRow }) {
  const t = useTranslations('activities.priorities');
  if (activity.priority === 'normal') return null;
  return (
    <Badge tone={activity.priority === 'high' ? 'warn' : 'neutral'}>{t(activity.priority)}</Badge>
  );
}

export const RecurringIcon = () => {
  const t = useTranslations('activities');
  return (
    <Repeat size={12} role="img" aria-label={t('recurring')} className="text-ink-3 shrink-0" />
  );
};

export function useOutcome(a: ActivityRow): string | null {
  const label = useLabel();
  const values = useListValues(a.type === 'meeting' ? 'meeting_outcome' : 'call_outcome');
  const found = values.find((v) => v.id === a.outcomeId);
  return found ? label(found.label) : null;
}

export function CompleteCheckbox({ activity }: { activity: ActivityRow }) {
  const t = useTranslations('activities');
  const ui = useActivityUi();
  const done = activity.status === 'completed';
  return (
    <Checkbox
      checked={done}
      disabled={!activity.can.edit || activity.status === 'cancelled'}
      aria-label={t(done ? 'reopenNamed' : 'completeNamed', { subject: activity.subject })}
      onCheckedChange={() => ui.toggle(activity)}
      className="size-4.5"
    />
  );
}

/** Registros vinculados: el principal y cuántos más hay. */
export function ActivityRecords({
  activity,
}: {
  activity: Pick<ActivityRow, 'customers' | 'leads' | 'opportunities'>;
}) {
  const t = useTranslations('activities');
  const [first, ...others] = activity.customers;
  const [opportunity, ...moreOpportunities] = activity.opportunities;
  const [lead, ...moreLeads] = activity.leads;
  if (!first && !opportunity && !lead) return <span className="text-ink-3">{t('personal')}</span>;
  const rest = first
    ? [...others, ...activity.opportunities, ...activity.leads]
    : opportunity
      ? [...moreOpportunities, ...activity.leads]
      : moreLeads;
  return (
    <span className="flex max-w-full min-w-0 items-center gap-1.5">
      {first ? (
        <CustomerLink customer={first} icon />
      ) : opportunity ? (
        <OpportunityLink opportunity={opportunity} />
      ) : lead ? (
        <LeadLink lead={lead} />
      ) : null}
      {rest.length > 0 ? (
        <span className="text-ink-3 shrink-0 text-xs" title={rest.map((c) => c.name).join(', ')}>
          {`+${rest.length}`}
        </span>
      ) : null}
    </span>
  );
}

/** Enlace a una oportunidad. Fuera del alcance de quien consulta es sólo el nombre (D25). */
export function OpportunityLink({ opportunity }: { opportunity: OpportunityRef }) {
  const t = useTranslations('activities');
  const label = (
    <>
      <Handshake
        size={16}
        strokeWidth={1.5}
        aria-label={t('opportunity')}
        className="text-ink-3 shrink-0"
      />
      <span className="truncate">{opportunity.name}</span>
    </>
  );
  if (opportunity.restricted)
    return <span className="flex min-w-0 items-center gap-1.5">{label}</span>;
  return (
    <Link
      href={`/opportunities/${opportunity.id}`}
      className="hover:text-accent-ink flex min-w-0 items-center gap-1.5 hover:underline"
    >
      {label}
    </Link>
  );
}

/** Enlace a un lead. Fuera del alcance de quien consulta es sólo el nombre (D25). */
export function LeadLink({ lead }: { lead: LeadRef }) {
  const t = useTranslations('activities');
  const label = (
    <>
      <Target size={16} strokeWidth={1.5} aria-label={t('lead')} className="text-ink-3 shrink-0" />
      <span className="truncate">{lead.name}</span>
    </>
  );
  if (lead.restricted) return <span className="flex min-w-0 items-center gap-1.5">{label}</span>;
  return (
    <Link
      href={`/leads/${lead.id}`}
      className="hover:text-accent-ink flex min-w-0 items-center gap-1.5 hover:underline"
    >
      {label}
    </Link>
  );
}
