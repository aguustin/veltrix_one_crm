'use client';

import type { Home, HomeWidget, ReportBlock } from '@crm/contracts';
import {
  Button,
  Card,
  Checkbox,
  cn,
  Dialog,
  IconButton,
  PageHeader,
  Skeleton,
  toast,
} from '@crm/ui';
import { ArrowDown, ArrowUp, SlidersHorizontal } from 'lucide-react';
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
import { useHome, useMetricFormat, useReportState, useSaveLayout } from '@/lib/reports';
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
                <Widget key={w.id} id={w.id} home={data} />
              ))}
          </div>
          {customizing ? <Customize home={data} onClose={() => setCustomizing(false)} /> : null}
        </>
      )}
    </div>
  );
}

function Widget({ id, home }: { id: HomeWidget; home: Home }) {
  const t = useTranslations('home');
  const block = home.blocks.find((b) => b.id === id);
  const title = t(`widgets.${id}`);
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
  const save = useSaveLayout();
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
  const submit = async (widgets = items) => {
    setBusy(true);
    try {
      await save({ widgets });
      toast({ title: t('saved') });
      onClose();
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('customizeTitle')}
      description={t('customizeHint')}
      footer={
        <>
          <Button variant="tertiary" onClick={() => void submit([])}>
            {t('reset')}
          </Button>
          <Button onClick={onClose}>{common('cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            {common('save')}
          </Button>
        </>
      }
    >
      <ul className="divide-line divide-y">
        {items.map((w, i) => {
          const name = t(`widgets.${w.id}`);
          return (
            <li key={w.id} className="flex items-center gap-2 py-1.5">
              <label className="flex flex-1 items-center gap-2 text-sm">
                <Checkbox
                  checked={!w.hidden}
                  onCheckedChange={(on) =>
                    setItems((list) =>
                      list.map((x) => (x.id === w.id ? { ...x, hidden: on !== true } : x)),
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
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}
