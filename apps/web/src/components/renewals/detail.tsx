'use client';

import type { RenewalDto, ServiceDto } from '@crm/contracts';
import {
  Banner,
  Button,
  buttonClass,
  EmptyState,
  IconButton,
  Menu,
  MenuItem,
  MenuSeparator,
  Skeleton,
  Tabs,
  toast,
  type TabItem,
} from '@crm/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Ban,
  Ellipsis,
  Pencil,
  Play,
  RefreshCw,
  SearchX,
  Trash2,
  TrendingUp,
  Undo2,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { CustomerLink, Member, When } from '@/components/customers/bits';
import { History } from '@/components/customers/history';
import { LoadError } from '@/components/load-error';
import { CreateOpportunityDialog } from '@/components/opportunities/create';
import { Money } from '@/components/proposals/bits';
import { useSession } from '@/components/session';
import { api, ApiError } from '@/lib/client-api';
import { useLookups } from '@/lib/customers';
import { opportunityHref } from '@/lib/opportunities';
import { refreshServices, useService, useServiceAction } from '@/lib/renewals';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';
import { useLabel } from '@/lib/use-label';
import { DueIn, HealthBadge, RenewalStatusBadge, ServiceStatusBadge, Variation } from './bits';
import {
  CancelServiceDialog,
  DirectRenewalDialog,
  NotRenewedDialog,
  ServiceFormDialog,
} from './dialogs';
import { Comments } from '@/components/customers/comments';

export function ServiceDetail({ id }: { id: string }) {
  const t = useTranslations('renewals');
  const service = useService(id);
  if (service.error && !service.data) {
    if (service.error instanceof ApiError && service.error.status === 404)
      return (
        <EmptyState
          icon={SearchX}
          title={t('notFound')}
          actions={
            <Link href="/renewals?tab=services" className={buttonClass()}>
              {t('backToList')}
            </Link>
          }
        />
      );
    return <LoadError error={service.error} retry={service.refetch} />;
  }
  if (!service.data)
    return (
      <div aria-busy className="flex flex-col gap-4">
        <Skeleton className="h-7 w-1/3" />
        <Skeleton className="h-64" />
      </div>
    );
  return <Detail service={service.data} />;
}

type Dialogs =
  'edit' | 'direct' | 'notRenewed' | 'undo' | 'cancel' | 'upsell' | 'cross_sell' | null;

/** La renovación del período en curso y, si la hubo, la automática que todavía se puede deshacer. */
function renewalsOf(s: ServiceDto) {
  const current = s.renewal ? (s.renewals.find((r) => r.id === s.renewal?.id) ?? null) : null;
  const undoable =
    s.renewals.find(
      (r) => r.status === 'renewed' && r.isAutomatic && s.currentTerm?.renewalId === r.id,
    ) ?? null;
  return { current, undoable };
}

function Detail({ service: s }: { service: ServiceDto }) {
  const t = useTranslations('renewals');
  const { can } = useSession();
  const [dialog, setDialog] = useState<Dialogs>(null);
  const { current, undoable } = renewalsOf(s);
  const close = () => setDialog(null);

  const tabs: TabItem[] = [
    { value: 'terms', label: t('detailTabs.terms'), content: <TermsTab service={s} /> },
    { value: 'renewals', label: t('detailTabs.renewals'), content: <RenewalsTab service={s} /> },
    {
      value: 'comments',
      label: t('detailTabs.comments'),
      content: <Comments target="service" id={s.id} />,
    },
    ...(can('audit.view')
      ? [
          {
            value: 'history',
            label: t('detailTabs.history'),
            content: <History path={`services/${s.id}`} queryKey={['service', s.id]} />,
          },
        ]
      : []),
  ];
  const [tab, setTab] = useState('terms');

  return (
    <>
      <Header service={s} current={current} undoable={undoable} onDialog={setDialog} />
      <Notices service={s} current={current} undoable={undoable} onDialog={setDialog} />
      <Summary service={s} />
      <Tabs label={t('recordTabs')} value={tab} onChange={setTab} items={tabs} />
      {dialog === 'edit' ? <ServiceFormDialog service={s} onClose={close} /> : null}
      {dialog === 'direct' && current ? (
        <DirectRenewalDialog service={s} renewal={current} onClose={close} />
      ) : null}
      {dialog === 'notRenewed' && current ? (
        <NotRenewedDialog service={s} renewal={current} onClose={close} />
      ) : null}
      {dialog === 'undo' && undoable ? (
        <NotRenewedDialog service={s} renewal={undoable} onClose={close} />
      ) : null}
      {dialog === 'cancel' ? <CancelServiceDialog service={s} onClose={close} /> : null}
      {dialog === 'upsell' || dialog === 'cross_sell' ? (
        <CreateOpportunityDialog
          party={s.party}
          defaultDealType={dialog}
          defaultName={t(dialog === 'upsell' ? 'upsellName' : 'crossSellName', { name: s.name })}
          onClose={close}
        />
      ) : null}
    </>
  );
}

function Header({
  service: s,
  current,
  undoable,
  onDialog,
}: {
  service: ServiceDto;
  current: RenewalDto | null;
  undoable: RenewalDto | null;
  onDialog: (d: Dialogs) => void;
}) {
  const t = useTranslations();
  const router = useRouter();
  const client = useQueryClient();
  const { showError } = useErrors();
  const start = useServiceAction<{ version: number }>((id) => `renewals/${id}/start`);
  const restore = useMutation({
    mutationFn: () => api(`services/${s.id}/restore`, { method: 'POST' }),
    onError: showError,
    onSettled: () => refreshServices(client, s.id),
  });
  const remove = useMutation({
    mutationFn: () => api(`services/${s.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast({
        title: t('renewals.deleted', { name: s.name }),
        action: { label: t('common.undo'), onClick: () => restore.mutate() },
      });
      router.push('/renewals?tab=services');
      void refreshServices(client);
    },
    onError: showError,
  });
  const live = !['cancelled', 'not_renewed'].includes(s.status);
  const canStart = s.can.renew && current?.status === 'upcoming';
  return (
    <header className="mb-4">
      <Link
        href="/renewals"
        className="text-ink-2 hover:text-ink mb-2 inline-flex items-center gap-1 text-sm"
      >
        <ArrowLeft size={14} aria-hidden />
        {t('renewals.backToList')}
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold">
            <span className="truncate">{s.name}</span>
            <ServiceStatusBadge status={s.status} />
          </h1>
          <p className="text-ink-2 mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <CustomerLink customer={s.party} icon />
            <HealthBadge status={s.health} />
            <span className="text-ink font-medium">
              <Money value={s.recurringAmount} currency={s.currency} />
              <span className="text-ink-2 font-normal">
                {' '}
                · {t(`proposals.recurrence.${s.recurrence}`)}
              </span>
            </span>
            <Member member={s.owner} />
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canStart && current ? (
            <>
              <Button
                variant="primary"
                icon={Play}
                loading={start.isPending}
                onClick={() =>
                  start.mutate(
                    { id: current.id, version: current.version },
                    {
                      onSuccess: (next) => {
                        const opp = next.renewals.find((r) => r.id === current.id)?.opportunity;
                        toast({
                          title: t('renewals.startedToast', { name: s.name }),
                          ...(opp
                            ? {
                                action: {
                                  label: t('renewals.openOpportunity'),
                                  onClick: () => router.push(opportunityHref(opp.id)),
                                },
                              }
                            : {}),
                        });
                      },
                    },
                  )
                }
              >
                {t('renewals.start')}
              </Button>
              <Button icon={RefreshCw} onClick={() => onDialog('direct')}>
                {t('renewals.directRenewal')}
              </Button>
              <Button icon={X} onClick={() => onDialog('notRenewed')}>
                {t('renewals.markNotRenewed')}
              </Button>
            </>
          ) : null}
          {current?.status === 'in_progress' &&
          current.opportunity &&
          !current.opportunity.restricted ? (
            <Link href={opportunityHref(current.opportunity.id)} className={buttonClass()}>
              {t('renewals.openOpportunity')}
            </Link>
          ) : null}
          {s.can.edit ? (
            <Button icon={Pencil} onClick={() => onDialog('edit')}>
              {t('renewals.edit')}
            </Button>
          ) : null}
          <Menu trigger={<IconButton icon={Ellipsis} label={t('ui.more')} />}>
            {s.can.createOpportunity ? (
              <>
                <MenuItem icon={TrendingUp} onSelect={() => onDialog('upsell')}>
                  {t('renewals.upsell')}
                </MenuItem>
                <MenuItem icon={TrendingUp} onSelect={() => onDialog('cross_sell')}>
                  {t('renewals.crossSell')}
                </MenuItem>
              </>
            ) : null}
            {undoable && s.can.renew ? (
              <MenuItem icon={Undo2} onSelect={() => onDialog('undo')}>
                {t('renewals.undoAutomatic')}
              </MenuItem>
            ) : null}
            {s.can.edit && live ? (
              <MenuItem icon={Ban} onSelect={() => onDialog('cancel')}>
                {t('renewals.cancelService.action')}
              </MenuItem>
            ) : null}
            {s.can.delete ? (
              <>
                <MenuSeparator />
                <MenuItem icon={Trash2} danger onSelect={() => remove.mutate()}>
                  {t('renewals.delete')}
                </MenuItem>
              </>
            ) : null}
          </Menu>
        </div>
      </div>
    </header>
  );
}

function Notices({
  service: s,
  current,
  undoable,
  onDialog,
}: {
  service: ServiceDto;
  current: RenewalDto | null;
  undoable: RenewalDto | null;
  onDialog: (d: Dialogs) => void;
}) {
  const t = useTranslations('renewals');
  const format = useFormat();
  const label = useLabel();
  const { data: lookups } = useLookups();
  const notices: React.ReactNode[] = [];
  if (undoable && s.currentTerm)
    notices.push(
      <Banner
        key="auto"
        tone="info"
        action={
          s.can.renew ? (
            <Button size="sm" onClick={() => onDialog('undo')}>
              {t('undoAutomatic')}
            </Button>
          ) : null
        }
      >
        {t('automaticBanner', { date: format.day(s.currentTerm.startDate) })}
      </Banner>,
    );
  if (s.status === 'expired' && current)
    notices.push(
      <Banner key="expired" tone="danger">
        {t('expiredBanner', { date: format.day(current.dueDate) })}
      </Banner>,
    );
  if (s.status === 'cancelled' && s.cancelledAt) {
    const reason = lookups?.lists.service_cancel_reason?.find((x) => x.id === s.cancelReasonId);
    notices.push(
      <Banner key="cancelled" tone="info">
        {t('cancelledBanner', { date: format.date(s.cancelledAt) })}
        {reason ? ` · ${label(reason.label)}` : null}
        {s.cancelComment ? ` · ${s.cancelComment}` : null}
      </Banner>,
    );
  }
  const lastNotRenewed = s.renewals.find((r) => r.status === 'not_renewed');
  if (s.status === 'not_renewed' && lastNotRenewed) {
    const reason =
      lookups?.lists.service_not_renewed_reason?.find(
        (x) => x.id === lastNotRenewed.outcomeReasonId,
      ) ?? lookups?.lists.lost_reason?.find((x) => x.id === lastNotRenewed.outcomeReasonId);
    notices.push(
      <Banner key="not_renewed" tone="warn">
        {t('notRenewedBanner', { date: format.day(lastNotRenewed.dueDate) })}
        {reason ? ` · ${label(reason.label)}` : null}
        {lastNotRenewed.outcomeComment ? ` · ${lastNotRenewed.outcomeComment}` : null}
      </Banner>,
    );
  }
  return notices.length > 0 ? <div className="mb-4 flex flex-col gap-2">{notices}</div> : null;
}

function Summary({ service: s }: { service: ServiceDto }) {
  const t = useTranslations();
  const format = useFormat();
  const term = s.currentTerm;
  const items: { label: string; value: React.ReactNode }[] = [
    {
      label: t('renewals.fields.currentTerm'),
      value: term
        ? `${format.day(term.startDate)} → ${term.endDate ? format.day(term.endDate) : t('renewals.indefinite')}`
        : '—',
    },
    {
      label: t('renewals.fields.termAmount'),
      value: term ? <Money value={term.amount} currency={term.currency} /> : '—',
    },
    {
      label: t('renewals.fields.nextRenewal'),
      value: s.renewal ? (
        <span className="inline-flex flex-wrap items-center gap-2">
          <DueIn day={s.renewal.dueDate} />
          <RenewalStatusBadge status={s.renewal.status} />
        </span>
      ) : (
        '—'
      ),
    },
    { label: t('renewals.fields.renewalMode'), value: t(`renewals.modes.${s.renewalMode}`) },
    {
      label: t('renewals.fields.renewalNoticeDays'),
      value: t('renewals.noticeDays', { days: s.renewalNoticeDays }),
    },
    { label: t('renewals.fields.product'), value: s.product?.name ?? '—' },
    {
      label: t('renewals.fields.origin'),
      value: s.originOpportunity ? (
        s.originOpportunity.restricted ? (
          s.originOpportunity.name
        ) : (
          <Link href={opportunityHref(s.originOpportunity.id)} className="hover:underline">
            {s.originOpportunity.name}
          </Link>
        )
      ) : (
        t('renewals.manualOrigin')
      ),
    },
    ...(s.originProposal
      ? [
          {
            label: t('renewals.fields.proposal'),
            value: (
              <Link href={`/proposals/${s.originProposal.id}`} className="hover:underline">
                {s.originProposal.number}
              </Link>
            ),
          },
        ]
      : []),
    ...(s.team ? [{ label: t('renewals.fields.team'), value: s.team.name }] : []),
  ];
  return (
    <section className="border-line mb-4 rounded-lg border p-4">
      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
        {items.map((i) => (
          <div key={i.label} className="flex min-w-0 flex-col gap-0.5">
            <dt className="text-ink-2">{i.label}</dt>
            <dd className="min-w-0">{i.value}</dd>
          </div>
        ))}
      </dl>
      {s.description ? (
        <p className="text-ink-2 mt-3 text-sm whitespace-pre-line">{s.description}</p>
      ) : null}
    </section>
  );
}

function TermsTab({ service: s }: { service: ServiceDto }) {
  const t = useTranslations('renewals');
  const format = useFormat();
  return (
    <table className="w-full text-sm">
      <caption className="sr-only">{t('detailTabs.terms')}</caption>
      <thead className="text-ink-2 text-left">
        <tr>
          <th className="py-1 font-normal">{t('columns.termNumber')}</th>
          <th className="py-1 font-normal">{t('columns.startDate')}</th>
          <th className="py-1 font-normal">{t('columns.endDate')}</th>
          <th className="py-1 text-right font-normal">{t('columns.termAmount')}</th>
        </tr>
      </thead>
      <tbody className="divide-line divide-y">
        {[...s.terms]
          .sort((a, b) => b.termNumber - a.termNumber)
          .map((term) => (
            <tr key={term.id} className={term.id === s.currentTerm?.id ? 'font-medium' : undefined}>
              <td className="py-2 tabular-nums">
                {term.termNumber}
                {term.id === s.currentTerm?.id ? (
                  <span className="text-ink-2 font-normal"> · {t('currentTerm')}</span>
                ) : null}
              </td>
              <td className="py-2">{format.day(term.startDate)}</td>
              <td className="py-2">{term.endDate ? format.day(term.endDate) : t('indefinite')}</td>
              <td className="py-2 text-right">
                <Money value={term.amount} currency={term.currency} />
              </td>
            </tr>
          ))}
      </tbody>
    </table>
  );
}

function RenewalsTab({ service: s }: { service: ServiceDto }) {
  const t = useTranslations('renewals');
  if (s.renewals.length === 0) return <p className="text-ink-2 text-sm">{t('noRenewals')}</p>;
  return (
    <ol className="divide-line flex flex-col divide-y">
      {s.renewals.map((r) => (
        <li key={r.id} className="flex flex-col gap-1 py-2 text-sm">
          <span className="flex flex-wrap items-center gap-2">
            <DueIn day={r.dueDate} />
            <RenewalStatusBadge status={r.status} />
            {r.isAutomatic ? <span className="text-ink-2">{t('automatic')}</span> : null}
          </span>
          <span className="text-ink-2 flex flex-wrap items-center gap-x-2">
            <Money value={r.from.amount} currency={r.from.currency} />
            {r.to ? (
              <>
                <span aria-hidden>→</span>
                <Money value={r.to.amount} currency={r.to.currency} />
                <Variation pct={r.variationPct} />
              </>
            ) : null}
            {r.opportunity ? (
              r.opportunity.restricted ? (
                <span>· {r.opportunity.name}</span>
              ) : (
                <Link href={opportunityHref(r.opportunity.id)} className="hover:underline">
                  · {r.opportunity.name}
                </Link>
              )
            ) : null}
          </span>
          {r.decidedAt ? (
            <span className="text-ink-2">
              {t('decidedOn')} <When iso={r.decidedAt} />
              {r.decidedBy ? ` · ${r.decidedBy.name}` : ''}
              {r.outcomeComment ? ` · ${r.outcomeComment}` : ''}
            </span>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
