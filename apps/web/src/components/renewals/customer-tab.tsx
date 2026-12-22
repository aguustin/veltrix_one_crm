'use client';

import { Button, Card, EmptyState, Skeleton } from '@crm/ui';
import { CalendarClock, Pencil, Plus, TrendingUp } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { CreateOpportunityDialog } from '@/components/opportunities/create';
import { Money } from '@/components/proposals/bits';
import { useSession } from '@/components/session';
import { useHealth, useServices } from '@/lib/renewals';
import { useFormat } from '@/lib/use-format';
import {
  DueIn,
  HealthBadge,
  RenewalStatusBadge,
  ServiceLink,
  ServiceStatusBadge,
  useHealthReason,
} from './bits';
import { HealthDialog, ServiceFormDialog } from './dialogs';

/** Salud del cliente con su explicación y, si se puede, el ajuste manual (D04, R17). */
export function HealthCard({ partyId }: { partyId: string }) {
  const t = useTranslations('renewals.health');
  const format = useFormat();
  const reason = useHealthReason();
  const health = useHealth(partyId);
  const [editing, setEditing] = useState(false);
  if (health.error) return <LoadError error={health.error} retry={health.refetch} />;
  if (!health.data) return <Skeleton className="h-24" />;
  const h = health.data;
  if (!h.status && !h.isManual) return null;
  return (
    <Card
      title={t('label')}
      action={
        h.can.edit ? (
          <Button size="sm" icon={Pencil} onClick={() => setEditing(true)}>
            {t('adjust')}
          </Button>
        ) : null
      }
    >
      <div className="flex flex-col gap-2 text-sm">
        <span className="flex flex-wrap items-center gap-2">
          <HealthBadge status={h.status} />
          {h.isManual ? <span className="text-ink-2">{t('manual')}</span> : null}
          {h.updatedAt ? (
            <span className="text-ink-3">
              {t('updatedAt', { date: format.dateTime(h.updatedAt) })}
            </span>
          ) : null}
        </span>
        {h.isManual && h.manual ? (
          <p>
            {t('manualReason', { name: h.manual.by?.name ?? '—', date: format.date(h.manual.at) })}{' '}
            “{h.manual.reason}”
            {h.auto && h.auto !== h.status ? (
              <span className="text-ink-2">
                {' '}
                · {t('rulesSay', { status: t(`statuses.${h.auto}`) })}
              </span>
            ) : null}
          </p>
        ) : null}
        {h.reasons.length > 0 ? (
          <div>
            <p className="text-ink-2">{t('why')}</p>
            <ul className="list-disc pl-5">
              {h.reasons.map((r, i) => (
                <li key={i}>{reason(r)}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
      {editing ? (
        <HealthDialog partyId={partyId} health={h} onClose={() => setEditing(false)} />
      ) : null}
    </Card>
  );
}

/** Servicios contratados del cliente, con alta, upselling y cross-selling. */
export function CustomerServices({ customer }: { customer: { id: string; name: string } }) {
  const t = useTranslations('renewals');
  const rt = useTranslations('proposals.recurrence');
  const { can } = useSession();
  const [dialog, setDialog] = useState<'new' | 'upsell' | 'cross_sell' | null>(null);
  const query = useMemo(() => ({ partyId: customer.id }), [customer.id]);
  const list = useServices(query, 100);
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const actions = (
    <div className="flex flex-wrap justify-end gap-2">
      {can('opportunities.create') && rows.length > 0 ? (
        <>
          <Button icon={TrendingUp} onClick={() => setDialog('upsell')}>
            {t('upsell')}
          </Button>
          <Button icon={TrendingUp} onClick={() => setDialog('cross_sell')}>
            {t('crossSell')}
          </Button>
        </>
      ) : null}
      {can('services.create') ? (
        <Button icon={Plus} onClick={() => setDialog('new')}>
          {t('new')}
        </Button>
      ) : null}
    </div>
  );

  let body: React.ReactNode;
  if (list.error && !list.data) body = <LoadError error={list.error} retry={list.refetch} />;
  else if (list.isPending) body = <Skeleton className="h-24" />;
  else if (rows.length === 0)
    body = <EmptyState icon={CalendarClock} title={t('noneForCustomer')} actions={actions} />;
  else
    body = (
      <>
        {actions}
        <ul className="divide-line flex flex-col divide-y">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="flex min-w-0 flex-col gap-1">
                <span className="flex flex-wrap items-center gap-2 font-medium">
                  <ServiceLink service={r} />
                  <ServiceStatusBadge status={r.status} />
                </span>
                <span className="text-ink-2 text-sm">
                  <Money value={r.recurringAmount} currency={r.currency} /> · {rt(r.recurrence)}
                </span>
              </div>
              {r.renewal ? (
                <span className="flex flex-wrap items-center gap-2 text-sm">
                  <DueIn day={r.renewal.dueDate} />
                  <RenewalStatusBadge status={r.renewal.status} />
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      </>
    );
  return (
    <div className="flex flex-col gap-4">
      <HealthCard partyId={customer.id} />
      {body}
      {dialog === 'new' ? (
        <ServiceFormDialog party={customer} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === 'upsell' || dialog === 'cross_sell' ? (
        <CreateOpportunityDialog
          party={customer}
          defaultDealType={dialog}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </div>
  );
}
