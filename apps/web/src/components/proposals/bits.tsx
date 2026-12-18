'use client';

import type { ProposalStatus, ProposalVersionStatus } from '@crm/contracts';
import { Badge } from '@crm/ui';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { proposalHref } from '@/lib/proposals';
import { useFormat } from '@/lib/use-format';

type Tone = 'neutral' | 'accent' | 'ok' | 'warn' | 'danger';

const STATUS_TONE: Record<ProposalStatus, Tone> = {
  draft: 'neutral',
  pending_approval: 'warn',
  approved: 'accent',
  sent: 'accent',
  accepted: 'ok',
  declined: 'danger',
  expired: 'warn',
  withdrawn: 'neutral',
  superseded: 'neutral',
};

export function ProposalStatusBadge({ status }: { status: ProposalStatus }) {
  const t = useTranslations('proposals.statuses');
  return <Badge tone={STATUS_TONE[status]}>{t(status)}</Badge>;
}

const VERSION_TONE: Record<ProposalVersionStatus, Tone> = {
  draft: 'neutral',
  pending_approval: 'warn',
  approved: 'accent',
  changes_requested: 'danger',
  sent: 'accent',
  superseded: 'neutral',
};

export function VersionStatusBadge({ status }: { status: ProposalVersionStatus }) {
  const t = useTranslations('proposals.versionStatuses');
  return <Badge tone={VERSION_TONE[status]}>{t(status)}</Badge>;
}

export function ProposalLink({ proposal }: { proposal: { id: string; number: string } }) {
  return (
    <Link
      href={proposalHref(proposal.id)}
      className="hover:text-accent-ink font-medium tabular-nums hover:underline"
    >
      {proposal.number}
    </Link>
  );
}

export function Money({ value, currency }: { value: string; currency: string }) {
  const format = useFormat();
  return <span className="tabular-nums">{format.money(value, currency)}</span>;
}

/** Fecha local de hoy (AAAA-MM-DD). */
export const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const addDaysIso = (day: string, days: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** Descuento legible: "10 %" o el importe en la moneda. */
export function useDiscountLabel() {
  const format = useFormat();
  return (d: { type: 'percent' | 'amount'; value: string } | null, currency: string) =>
    !d || Number(d.value) === 0
      ? null
      : d.type === 'percent'
        ? format.percent(Number(d.value))
        : format.money(d.value, currency);
}
