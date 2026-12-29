'use client';

import type { ReportSeries } from '@crm/contracts';
import { Banner, Button, Card, ConfirmDialog, PageHeader, Skeleton, toast } from '@crm/ui';
import { ArrowLeft, Pencil, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { BarChart } from '@/components/reports/bits';
import { useGoal, useGoalMutations } from '@/lib/goals';
import { drillHref } from '@/lib/reports';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';
import { GoalStatusBadge, ProgressBar, useGoalValue, usePeriodLabel } from './bits';
import { GoalDialog } from './list';

/** Detalle de objetivo: evolución contra lo esperado, aporte por miembro y lo que suma. */
export function GoalDetailPage({ id }: { id: string }) {
  const t = useTranslations('goals');
  const query = useGoal(id);
  const router = useRouter();
  const format = useFormat();
  const { remove } = useGoalMutations();
  const { showError } = useErrors();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const goal = query.data;
  const { me } = useSession();
  const value = useGoalValue(me.organization.baseCurrency);
  const period = usePeriodLabel();
  if (query.error && !goal) return <LoadError error={query.error} retry={query.refetch} />;
  if (!goal) return <Skeleton className="h-96" />;
  const unit = goal.unit === 'amount' ? ('amount' as const) : ('count' as const);
  const evolution: ReportSeries = {
    id: 'goal',
    unit,
    buckets: goal.evolution.map((p) => ({ from: p.day, to: p.day })),
    series: [
      { id: 'actual', label: t('series.actual'), values: goal.evolution.map((p) => p.actual) },
      {
        id: 'expected',
        label: t('series.expected'),
        values: goal.evolution.map((p) => p.expected),
      },
    ],
  };
  return (
    <div className="flex flex-col gap-4">
      <Link
        href="/reports/goals"
        className="text-ink-2 hover:text-ink inline-flex items-center gap-1 text-sm"
      >
        <ArrowLeft size={14} aria-hidden />
        {t('back')}
      </Link>
      <PageHeader
        title={goal.name}
        description={`${t(`metrics.${goal.metric}`)} · ${period(goal)} · ${goal.assignee.name}`}
        actions={
          <>
            {goal.canEdit ? (
              <Button icon={Pencil} onClick={() => setEditing(true)}>
                {t('edit')}
              </Button>
            ) : null}
            {goal.canDelete ? (
              <Button icon={Trash2} variant="tertiary" onClick={() => setDeleting(true)}>
                {t('delete')}
              </Button>
            ) : null}
          </>
        }
      />
      <Card>
        <div className="grid gap-4 sm:grid-cols-4">
          <Stat label={t('columns.target')} value={value(goal, goal.targetBase)} />
          <Stat label={t('series.actual')} value={value(goal, goal.actual)} />
          <Stat label={t('series.expected')} value={value(goal, goal.expected)} />
          <Stat label={t('columns.projection')} value={value(goal, goal.projection)} />
        </div>
        <div className="mt-4 flex items-center gap-3">
          <div className="flex-1">
            <ProgressBar goal={goal} />
          </div>
          <GoalStatusBadge goal={goal} />
        </div>
        {goal.targetBase === null ? <Banner tone="warn">{t('noRate')}</Banner> : null}
        {goal.excluded > 0 ? (
          <p className="text-ink-3 mt-2 text-xs">{t('excluded', { count: goal.excluded })}</p>
        ) : null}
        {goal.drill ? (
          <Link
            href={drillHref(goal.drill)}
            className="text-accent-ink mt-2 inline-block text-sm hover:underline"
          >
            {t('openList')}
          </Link>
        ) : null}
      </Card>
      {goal.evolution.length > 0 ? (
        <Card title={t('evolution')}>
          <BarChart
            chart={evolution}
            currency={me.organization.baseCurrency}
            title={t('evolution')}
          />
        </Card>
      ) : null}
      {goal.contribution.length > 0 ? (
        <Card title={t('contribution')}>
          <ul className="divide-line divide-y text-sm">
            {goal.contribution.map((m) => (
              <li key={m.id} className="flex justify-between py-1.5">
                <span>
                  {m.name}
                  {!m.active ? (
                    <span className="text-ink-3 ml-1 text-xs">{t('inactive')}</span>
                  ) : null}
                </span>
                <span className="tabular-nums">{value(goal, m.actual)}</span>
              </li>
            ))}
            {goal.others !== null && goal.others !== 0 ? (
              <li className="text-ink-2 flex justify-between py-1.5">
                <span>{t('others')}</span>
                <span className="tabular-nums">{value(goal, goal.others)}</span>
              </li>
            ) : null}
          </ul>
        </Card>
      ) : null}
      {goal.records.length > 0 ? (
        <Card title={t('records')}>
          <table className="w-full text-sm">
            <tbody>
              {goal.records.map((r) => (
                <tr key={r.id} className="border-line border-b">
                  <td className="py-1.5 pr-3">
                    <Link href={`/opportunities?open=${r.id}`} className="hover:underline">
                      {r.name}
                    </Link>
                  </td>
                  <td className="text-ink-2 py-1.5 pr-3">{format.date(r.day)}</td>
                  <td className="py-1.5 text-right tabular-nums">
                    {goal.metric === 'won_amount' ? value(goal, r.value) : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {goal.recordsTruncated ? (
            <p className="text-ink-3 mt-2 text-xs">{t('truncated')}</p>
          ) : null}
        </Card>
      ) : null}
      {editing ? <GoalDialog goal={goal} onClose={() => setEditing(false)} /> : null}
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t('deleteTitle')}
        description={t('deleteHint')}
        confirmLabel={t('delete')}
        danger
        onConfirm={async () => {
          try {
            await remove(goal.id);
            toast({ title: t('deleted') });
            router.push('/reports/goals');
          } catch (error) {
            showError(error);
          }
        }}
      />
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-ink-2 text-xs">{label}</p>
      <p className="text-lg font-semibold tabular-nums">{value}</p>
    </div>
  );
}
