'use client';

import { LEAD_UNCONTACTED_HOURS, type LeadRow, type LeadStatusDto } from '@crm/contracts';
import { Badge, CategoryBadge, type Category } from '@crm/ui';
import { useTranslations } from 'next-intl';
import { useLeadStatuses } from '@/lib/leads';
import { useLabel } from '@/lib/use-label';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export const statusName = (
  label: ReturnType<typeof useLabel>,
  status: LeadStatusDto | undefined,
): string => (status ? label(status.name) : '');

export function useStatus(id: string | null | undefined): LeadStatusDto | undefined {
  return useLeadStatuses().find((s) => s.id === id);
}

export function LeadStatusBadge({ statusId }: { statusId: string }) {
  const label = useLabel();
  const status = useStatus(statusId);
  if (!status) return null;
  return (
    <CategoryBadge color={(status.color ?? 'gray') as Category}>{label(status.name)}</CategoryBadge>
  );
}

/** Abierto y sin primer contacto después del umbral (V11): "Sin contactar · 26 h". */
export function uncontactedHours(
  lead: Pick<LeadRow, 'firstContactedAt' | 'createdAt'>,
  open: boolean,
  now = Date.now(),
): number | null {
  if (!open || lead.firstContactedAt) return null;
  const hours = Math.floor((now - new Date(lead.createdAt).getTime()) / HOUR_MS);
  return hours >= LEAD_UNCONTACTED_HOURS ? hours : null;
}

export function Uncontacted({ lead }: { lead: LeadRow }) {
  const t = useTranslations('leads');
  const status = useStatus(lead.statusId);
  const open = status?.category === 'open' || status?.category === 'qualified';
  const hours = uncontactedHours(lead, open);
  if (hours === null) return null;
  return <Badge tone="warn">{t('uncontacted', { hours })}</Badge>;
}

export const daysInStatus = (lead: Pick<LeadRow, 'statusChangedAt'>, now = Date.now()) =>
  Math.max(0, Math.floor((now - new Date(lead.statusChangedAt).getTime()) / DAY_MS));

/** Abierto o calificado: se puede mover a mano entre estos. */
export const isActive = (status: LeadStatusDto | undefined) =>
  status?.category === 'open' || status?.category === 'qualified';
