'use client';

import type { HealthReason, HealthStatus, RenewalStatus, ServiceStatus } from '@crm/contracts';
import { Badge, type Tone } from '@crm/ui';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { serviceHref } from '@/lib/renewals';
import { useFormat } from '@/lib/use-format';

const SERVICE_TONE: Record<ServiceStatus, Tone> = {
  active: 'ok',
  expiring: 'warn',
  expired: 'danger',
  not_renewed: 'neutral',
  cancelled: 'neutral',
};
export const SERVICE_STATUSES = Object.keys(SERVICE_TONE) as ServiceStatus[];

export function ServiceStatusBadge({ status }: { status: ServiceStatus }) {
  const t = useTranslations('renewals.statuses');
  return <Badge tone={SERVICE_TONE[status]}>{t(status)}</Badge>;
}

const RENEWAL_TONE: Record<RenewalStatus, Tone> = {
  upcoming: 'neutral',
  in_progress: 'accent',
  renewed: 'ok',
  not_renewed: 'warn',
  cancelled: 'neutral',
};

export function RenewalStatusBadge({ status }: { status: RenewalStatus }) {
  const t = useTranslations('renewals.renewalStatuses');
  return <Badge tone={RENEWAL_TONE[status]}>{t(status)}</Badge>;
}

const HEALTH_TONE: Record<HealthStatus, Tone> = {
  active: 'ok',
  inactive: 'neutral',
  at_risk: 'danger',
};

/** Salud del cliente (D04). Sin estado: el registro no es cliente. */
export function HealthBadge({ status }: { status: HealthStatus | null }) {
  const t = useTranslations('renewals.health.statuses');
  if (!status) return null;
  return <Badge tone={HEALTH_TONE[status]}>{t(status)}</Badge>;
}

/** Explicación de cada regla que se cumplió (R17). */
export function useHealthReason() {
  const t = useTranslations('renewals.health.reasons');
  const format = useFormat();
  return (r: HealthReason): string => {
    switch (r.code) {
      case 'renewal_overdue':
        return t('renewal_overdue', { days: r.days, name: r.serviceName });
      case 'no_interaction':
        return r.days === null ? t('never_interacted') : t('no_interaction', { days: r.days });
      case 'live_services':
        return t('live_services', { count: r.count });
      case 'recent_win':
        return t('recent_win', { date: format.day(r.closedOn) });
      case 'nothing_recent':
        return t('nothing_recent', { months: r.months });
    }
  };
}

export function ServiceLink({ service }: { service: { id: string; name: string } }) {
  return (
    <Link href={serviceHref(service.id)} className="truncate hover:underline">
      {service.name}
    </Link>
  );
}

/** Días hasta el vencimiento (negativo: vencida). */
export const daysUntil = (day: string, now: Date) => {
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((Date.parse(`${day}T00:00:00Z`) - today) / 86_400_000);
};

export function DueIn({ day }: { day: string }) {
  const t = useTranslations('renewals');
  const format = useFormat();
  const days = daysUntil(day, format.now);
  return (
    <span className={days < 0 ? 'text-danger' : days <= 30 ? 'text-warn' : undefined}>
      {format.day(day)}
      <span className="text-ink-2">
        {' '}
        · {days < 0 ? t('overdueBy', { days: -days }) : t('dueIn', { days })}
      </span>
    </span>
  );
}

/** Variación de importe entre períodos, en moneda base. */
export function Variation({ pct }: { pct: string | null }) {
  const format = useFormat();
  if (pct === null) return <span className="text-ink-3">—</span>;
  const n = Number(pct);
  return (
    <span
      className={
        n > 0 ? 'text-ok tabular-nums' : n < 0 ? 'text-danger tabular-nums' : 'tabular-nums'
      }
    >
      {n > 0 ? '+' : ''}
      {format.percent(n)}
    </span>
  );
}
