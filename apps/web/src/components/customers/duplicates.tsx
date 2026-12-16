'use client';

import type { CustomerRow, DuplicatePair, MergeRecordDto } from '@crm/contracts';
import { Badge, Button, buttonClass, EmptyState, PageHeader, Skeleton, toast } from '@crm/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CopyCheck, Undo2 } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { refreshCustomers } from '@/lib/customers';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';
import { CustomerLink, Member, StatusBadge, When } from './bits';

/** Pares sospechosos y fusiones recientes, que todavía se pueden deshacer. */
export function DuplicatesPage() {
  const t = useTranslations('duplicates');
  const customers = useTranslations('customers');
  const client = useQueryClient();
  const { showError } = useErrors();
  const queryKey = ['customers', 'duplicates'];
  const duplicates = useQuery({
    queryKey,
    queryFn: () => api<{ items: DuplicatePair[]; hasMore: boolean }>('customers/duplicates'),
  });
  const dismiss = useMutation({
    mutationFn: (id: string) => api(`customers/duplicates/${id}/dismiss`, { method: 'POST' }),
    onSuccess: () => toast({ title: t('dismissed') }),
    onError: showError,
    onSettled: () => client.invalidateQueries({ queryKey }),
  });

  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('description')}
        breadcrumbs={
          <Link
            href="/customers"
            className="text-ink-2 hover:text-ink mb-1 inline-flex items-center gap-1 rounded-sm text-sm"
          >
            <ArrowLeft size={16} strokeWidth={1.5} aria-hidden />
            {customers('backToList')}
          </Link>
        }
      />
      {duplicates.error ? (
        <LoadError error={duplicates.error} retry={duplicates.refetch} />
      ) : duplicates.isPending ? (
        <Skeleton className="h-24" />
      ) : duplicates.data.items.length === 0 ? (
        <EmptyState icon={CopyCheck} title={t('empty')} description={t('emptyBody')} />
      ) : (
        <ul className="flex flex-col gap-3">
          {duplicates.data.items.map((pair) => (
            <li key={pair.id} className="border-line-strong rounded-md border p-3">
              <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
                <Badge tone={pair.score >= 90 ? 'danger' : 'warn'}>
                  {t('score', { score: pair.score })}
                </Badge>
                {pair.reasons.map((r) => (
                  <Badge key={r}>{customers(`duplicateReasons.${r}`)}</Badge>
                ))}
                <span className="ml-auto flex gap-2">
                  <Button
                    size="sm"
                    disabled={dismiss.isPending}
                    onClick={() => dismiss.mutate(pair.id)}
                  >
                    {t('dismiss')}
                  </Button>
                  <Link
                    href={`/customers/merge?a=${pair.a.id}&b=${pair.b.id}`}
                    className={buttonClass('primary', 'sm')}
                  >
                    {t('compare')}
                  </Link>
                </span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Side row={pair.a} />
                <Side row={pair.b} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {duplicates.data?.hasMore ? <p className="text-ink-3 mt-3 text-sm">{t('more')}</p> : null}
      <RecentMerges />
    </>
  );
}

function Side({ row }: { row: CustomerRow }) {
  return (
    <div className="bg-sunken flex min-w-0 flex-col gap-1 rounded-sm p-2.5 text-sm">
      <span className="flex flex-wrap items-center gap-2 font-medium">
        <CustomerLink customer={{ ...row, restricted: false }} icon />
        <StatusBadge status={row.relationshipStatus} />
      </span>
      <span className="text-ink-2 truncate">
        {[row.email, row.phone, row.city].filter(Boolean).join(' · ')}
      </span>
      <span className="flex flex-wrap items-center gap-x-3">
        <Member member={row.owner} />
        <span className="text-ink-3 text-xs">
          <When iso={row.createdAt} />
        </span>
      </span>
    </div>
  );
}

function RecentMerges() {
  const t = useTranslations('duplicates');
  const format = useFormat();
  const client = useQueryClient();
  const { can } = useSession();
  const { showError } = useErrors();
  const merges = useQuery({
    queryKey: ['customers', 'merges'],
    queryFn: () => api<{ items: MergeRecordDto[] }>('customers/merges'),
    select: (d) => d.items,
  });
  const undo = useMutation({
    mutationFn: (id: string) => api(`customers/merges/${id}/undo`, { method: 'POST' }),
    onSuccess: () => toast({ title: t('undone') }),
    onError: showError,
    onSettled: () => refreshCustomers(client),
  });
  if (!merges.data?.length) return null;
  return (
    <section className="mt-8">
      <h2 className="text-md mb-2 font-semibold">{t('recent')}</h2>
      <ul className="border-line-strong divide-line divide-y rounded-md border">
        {merges.data.map((m) => (
          <li
            key={m.id}
            className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-sm"
          >
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-x-1.5">
                {t('mergedInto', { name: m.mergedName })}
                <CustomerLink customer={m.survivor} icon />
              </span>
              <span className="text-ink-3 block text-xs">
                {[
                  m.mergedBy?.name,
                  format.dateTime(m.mergedAt),
                  t('until', { date: format.date(m.revertibleUntil) }),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
            {/* Deshacer devuelve un registro de la papelera: exige también poder eliminar. */}
            {can('customers.delete') ? (
              <Button
                size="sm"
                icon={Undo2}
                disabled={undo.isPending}
                onClick={() => undo.mutate(m.id)}
              >
                {t('undo')}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
