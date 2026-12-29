'use client';

import { localDate } from '@crm/shared';
import type { Home, HomeLayout, ReportBlock } from '@crm/contracts';
import {
  Button,
  Card,
  Checkbox,
  cn,
  Dialog,
  IconButton,
  PageHeader,
  Select,
  Skeleton,
  toast,
} from '@crm/ui';
import { ArrowDown, ArrowUp, SlidersHorizontal, X } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { HomeAgenda } from '@/components/activities/my-day';
import { LoadError } from '@/components/load-error';
import { StartChecklist, useFirstRun } from '@/components/onboarding/start';
import { BarChart, MetricGrid, ScopeLegend } from '@/components/reports/bits';
import { ReportFilterBar } from '@/components/reports/filters';
import { TableSection } from '@/components/reports/page';
import { useSession } from '@/components/session';
import { GoalStatusBadge, ProgressBar, useGoalValue } from '@/components/goals/bits';
import { BuilderResult } from '@/components/reports/builder';
import { useGoals } from '@/lib/goals';
import { useRoles } from '@/lib/queries';
import {
  useHome,
  useMetricFormat,
  useReportState,
  useResetLayout,
  useSavedReports,
  useSaveLayout,
  useSaveRoleLayout,
} from '@/lib/reports';
import { useLabel } from '@/lib/use-label';
import { useErrors } from '@/lib/use-errors';
import { HelpButton } from '@/components/help/help';

/** Inicio por rol (docs/ux-ui.md §7.1 y §8). */
export function HomeDashboard({ setup }: { setup?: ReactNode }) {
  const t = useTranslations('home');
  const { me } = useSession();
  useFirstRun();
  const { preset, filters, set } = useReportState();
  const home = useHome(filters);
  const [customizing, setCustomizing] = useState(false);
  const data = home.data;
  const money = useMetricFormat(data?.baseCurrency ?? null);
  const action = data ? (
    <Button icon={SlidersHorizontal} onClick={() => setCustomizing(true)}>
      {t('customize')}
    </Button>
  ) : null;
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        help={<HelpButton />}
        title={t('greeting', { name: me.member.displayName })}
        description={
          data
            ? t('line', {
                today: data.line.today,
                overdue: data.line.overdue,
                stalled: data.line.stalled,
                amount: money('amount', data.line.stalledAmount),
              })
            : me.organization.name
        }
        actions={action}
      />
      <StartChecklist />
      {setup}
      {home.error && !data ? (
        <LoadError error={home.error} retry={home.refetch} />
      ) : !data ? (
        <Skeleton className="h-96" />
      ) : (
        <>
          {data.blocks.length > 0 ? (
            <ReportFilterBar
              preset={preset}
              filters={filters}
              set={set}
              show={
                data.profile === 'admin'
                  ? []
                  : data.profile === 'seller'
                    ? ['pipelineId']
                    : ['teamId', 'ownerId', 'pipelineId']
              }
            />
          ) : (
            <p className="text-ink-3 text-sm">{t('noReports')}</p>
          )}
          {data.blocks.length > 0 ? <ScopeLegend report={data} /> : null}
          <div className={cn('grid gap-4 xl:grid-cols-2', home.isPlaceholderData && 'opacity-60')}>
            {data.layout
              .filter((w) => !w.hidden)
              .map((w) => (
                <Widget key={w.reportId ?? w.id} item={w} home={data} />
              ))}
          </div>
          {customizing ? <Customize home={data} onClose={() => setCustomizing(false)} /> : null}
        </>
      )}
    </div>
  );
}

function Widget({ item, home }: { item: Home['layout'][number]; home: Home }) {
  const t = useTranslations('home');
  const id = item.id;
  const block = home.blocks.find((b) => b.id === id);
  const title = id === 'report' ? (item.name ?? '') : t(`widgets.${id}`);
  if (id === 'report' && item.reportId) {
    return (
      <Card
        title={title}
        action={
          <Link
            href={`/reports/library/${item.reportId}`}
            className="text-accent-ink text-sm hover:underline"
          >
            {t('openReport')}
          </Link>
        }
      >
        <BuilderResult
          report={home}
          chart={item.chart ?? 'bar'}
          title={title}
          blockId={`report:${item.reportId}`}
        />
      </Card>
    );
  }
  if (id === 'goals') {
    return (
      <Card
        title={title}
        action={
          <Link href="/reports/goals" className="text-accent-ink text-sm hover:underline">
            {t('openGoals')}
          </Link>
        }
      >
        <GoalsWidget home={home} />
      </Card>
    );
  }
  if (id === 'agenda') {
    return (
      <Card
        title={title}
        action={
          <Link href="/activities" className="text-accent-ink text-sm hover:underline">
            {t('openAgenda')}
          </Link>
        }
      >
        <HomeAgenda />
      </Card>
    );
  }
  if (!block) return null;
  const wide = id === 'kpis' || id === 'evolution';
  return (
    <Card title={title} className={cn(wide && 'xl:col-span-2')}>
      <BlockBody
        block={block}
        home={home}
        title={title}
        stacked={home.profile === 'supervisor' && id === 'evolution'}
      />
    </Card>
  );
}

function BlockBody({
  block,
  home,
  title,
  stacked,
}: {
  block: ReportBlock;
  home: Home;
  title: string;
  stacked: boolean;
}) {
  return (
    <div className="flex flex-col gap-4">
      {block.metrics.length > 0 ? <MetricGrid metrics={block.metrics} report={home} /> : null}
      {block.series.map((s) => (
        <BarChart
          key={s.id}
          chart={s}
          currency={home.baseCurrency}
          title={title}
          stacked={stacked}
        />
      ))}
      {block.tables.map((table) => (
        <TableSection key={table.id} table={table} report={home} />
      ))}
    </div>
  );
}

/** P1: mostrar u ocultar y reordenar los widgets del tablero del rol. */
function Customize({ home, onClose }: { home: Home; onClose: () => void }) {
  const t = useTranslations('home');
  const common = useTranslations('common');
  const label = useLabel();
  const { can } = useSession();
  const save = useSaveLayout();
  const reset = useResetLayout();
  const saveRole = useSaveRoleLayout();
  const saved = useSavedReports();
  const canRoles = can('settings.views.manage');
  const roles = useRoles();
  const [roleId, setRoleId] = useState('');
  const { showError } = useErrors();
  const [items, setItems] = useState(home.layout);
  const [busy, setBusy] = useState(false);
  const move = (i: number, by: number) =>
    setItems((list) => {
      const next = [...list];
      const [item] = next.splice(i, 1);
      next.splice(i + by, 0, item!);
      return next;
    });
  const widgets = (): HomeLayout['widgets'] =>
    items.map((w) => ({
      id: w.id,
      hidden: w.hidden,
      ...(w.reportId ? { reportId: w.reportId } : {}),
    }));
  const run = async (fn: () => Promise<unknown>, message: string) => {
    setBusy(true);
    try {
      await fn();
      toast({ title: message });
      onClose();
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
    }
  };
  const submit = () => run(() => save({ widgets: widgets() }), t('saved'));
  const pinnable = (saved.data ?? []).filter((r) => !items.some((w) => w.reportId === r.id));
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('customizeTitle')}
      description={t('customizeHint')}
      footer={
        <>
          <Button variant="tertiary" onClick={() => void run(reset, t('resetDone'))}>
            {home.layoutSource === 'member' ? t('reset') : t('resetSame')}
          </Button>
          <Button onClick={onClose}>{common('cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            {common('save')}
          </Button>
        </>
      }
    >
      <p className="text-ink-3 mb-2 text-xs">{t(`layoutSource.${home.layoutSource}`)}</p>
      <ul className="divide-line divide-y">
        {items.map((w, i) => {
          const name = w.id === 'report' ? (w.name ?? '') : t(`widgets.${w.id}`);
          return (
            <li key={w.reportId ?? w.id} className="flex items-center gap-2 py-1.5">
              <label className="flex flex-1 items-center gap-2 text-sm">
                <Checkbox
                  checked={!w.hidden}
                  onCheckedChange={(on) =>
                    setItems((list) =>
                      list.map((x, j) => (j === i ? { ...x, hidden: on !== true } : x)),
                    )
                  }
                />
                {name}
              </label>
              <IconButton
                icon={ArrowUp}
                label={t('moveUp', { name })}
                disabled={i === 0}
                onClick={() => move(i, -1)}
              />
              <IconButton
                icon={ArrowDown}
                label={t('moveDown', { name })}
                disabled={i === items.length - 1}
                onClick={() => move(i, 1)}
              />
              {w.id === 'report' ? (
                <IconButton
                  icon={X}
                  label={t('unpin', { name })}
                  onClick={() => setItems((list) => list.filter((_, j) => j !== i))}
                />
              ) : null}
            </li>
          );
        })}
      </ul>
      {pinnable.length > 0 && items.filter((w) => w.id === 'report').length < 6 ? (
        <Select
          className="mt-3"
          aria-label={t('pin')}
          value=""
          onChange={(e) => {
            const r = pinnable.find((x) => x.id === e.target.value);
            if (r)
              setItems((list) => [
                ...list,
                {
                  id: 'report',
                  hidden: false,
                  reportId: r.id,
                  name: r.name,
                  chart: r.definition.chart,
                },
              ]);
          }}
        >
          <option value="">{t('pin')}</option>
          {pinnable.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </Select>
      ) : null}
      {canRoles ? (
        <div className="border-line mt-4 flex flex-col gap-2 border-t pt-3">
          <p className="text-sm font-medium">{t('roleLayout')}</p>
          <p className="text-ink-3 text-xs">{t('roleLayoutHint')}</p>
          <div className="flex gap-2">
            <Select
              aria-label={t('role')}
              value={roleId}
              onChange={(e) => setRoleId(e.target.value)}
            >
              <option value="">{t('role')}</option>
              {(roles.data ?? []).map((r) => (
                <option key={r.id} value={r.id}>
                  {label(r.name)}
                </option>
              ))}
            </Select>
            <Button
              disabled={!roleId || busy}
              onClick={() =>
                void run(
                  () =>
                    saveRole(roleId, {
                      // Al rol sólo pasan los widgets que su perfil admite; el servidor lo valida.
                      widgets: widgets().filter(
                        (w) =>
                          w.id !== 'report' ||
                          saved.data?.some((r) => r.id === w.reportId && r.visibility === 'org'),
                      ),
                    }),
                  t('roleSaved'),
                )
              }
            >
              {t('saveForRole')}
            </Button>
            <Button
              variant="tertiary"
              disabled={!roleId || busy}
              onClick={() => void run(() => saveRole(roleId, null), t('roleReset'))}
            >
              {t('resetRole')}
            </Button>
          </div>
        </div>
      ) : null}
    </Dialog>
  );
}

/** Objetivos vigentes de quien mira (K36, K37); su alcance lo da `goals.view`. */
function GoalsWidget({ home }: { home: Home }) {
  const t = useTranslations('home');
  const { me } = useSession();
  const today = localDate(new Date(), me.organization.timezone);
  const goals = useGoals({ from: today, to: today });
  const value = useGoalValue(home.baseCurrency);
  if (!goals.data) return <Skeleton className="h-24" />;
  if (goals.data.items.length === 0) return <p className="text-ink-3 text-sm">{t('noGoals')}</p>;
  return (
    <ul className="flex flex-col gap-3">
      {goals.data.items.slice(0, 6).map((g) => (
        <li key={g.id} className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2 text-sm">
            <Link href={`/reports/goals/${g.id}`} className="truncate hover:underline">
              {g.name}
              {g.assignee.type === 'team' || g.assignee.id !== me.member.id ? (
                <span className="text-ink-3"> · {g.assignee.name}</span>
              ) : null}
            </Link>
            <GoalStatusBadge goal={g} />
          </div>
          <ProgressBar goal={g} />
          <span className="text-ink-2 text-xs tabular-nums">
            {value(g, g.actual)} / {value(g, g.targetBase)}
          </span>
        </li>
      ))}
    </ul>
  );
}
