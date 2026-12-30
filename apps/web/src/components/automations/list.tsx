'use client';

import {
  RULE_TEMPLATES,
  type AutomationRuleRow,
  type AutomationRunRow,
  type SequenceRow,
} from '@crm/contracts';
import {
  Badge,
  Button,
  DataTable,
  Drawer,
  EmptyState,
  Field,
  Input,
  Menu,
  MenuItem,
  MenuLabel,
  PageHeader,
  Segmented,
  Select,
  toast,
  type ColumnDef,
} from '@crm/ui';
import { History, ListOrdered, Plus, RotateCcw, Workflow } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import { Member, When } from '@/components/customers/bits';
import { HelpButton } from '@/components/help/help';
import { LoadError } from '@/components/load-error';
import {
  ruleHref,
  sequenceHref,
  useRetryRun,
  useRules,
  useRun,
  useRuns,
  useSequences,
} from '@/lib/automations';
import { useDebounced } from '@/lib/use-debounced';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';
import { ENTITIES, RuleStatusBadge, RunStatusBadge, useCanManage } from './bits';
import { PoolsTab } from './pools';
import { IntelligenceTab } from '@/components/intelligence/settings';

const TABS = ['rules', 'sequences', 'pools', 'intelligence', 'runs'] as const;
type Tab = (typeof TABS)[number];

/** Automatizaciones (M13, docs/ux-ui.md §7.13): reglas, secuencias, reparto de leads e historial. */
export function AutomationsPage() {
  const t = useTranslations('automations');
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const canManage = useCanManage();
  const raw = params.get('tab') as Tab | null;
  const tab: Tab = raw && TABS.includes(raw) ? raw : 'rules';
  const run = params.get('run');

  const set = useCallback(
    (next: Record<string, string | null>) => {
      const search = new URLSearchParams(window.location.search);
      for (const [k, v] of Object.entries(next)) {
        if (v === null) search.delete(k);
        else search.set(k, v);
      }
      const s = search.toString();
      router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
    },
    [pathname, router],
  );

  const actions = !canManage ? null : tab === 'rules' ? (
    <Menu
      align="end"
      trigger={
        <Button variant="primary" icon={Plus}>
          {t('newRule')}
        </Button>
      }
    >
      <MenuItem onSelect={() => router.push(ruleHref('new'))}>{t('blankRule')}</MenuItem>
      <MenuLabel>{t('templatesLabel')}</MenuLabel>
      {RULE_TEMPLATES.map((tpl) => (
        <MenuItem
          key={tpl.key}
          onSelect={() => router.push(`${ruleHref('new')}?template=${tpl.key}`)}
        >
          {t(`templates.${tpl.key}.name`)}
        </MenuItem>
      ))}
    </Menu>
  ) : tab === 'sequences' ? (
    <Button variant="primary" icon={Plus} onClick={() => router.push(sequenceHref('new'))}>
      {t('newSequence')}
    </Button>
  ) : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        help={<HelpButton />}
        title={t('title')}
        description={t('description')}
        actions={actions}
      />
      <div className="mb-3">
        <Segmented
          label={t('tabsLabel')}
          value={tab}
          onChange={(v) =>
            set({ tab: v === 'rules' ? null : v, status: null, q: null, rule: null })
          }
          options={TABS.map((x) => ({ value: x, label: t(`tabs.${x}`) }))}
        />
      </div>
      {tab === 'rules' ? <RulesTab set={set} /> : null}
      {tab === 'sequences' ? <SequencesTab /> : null}
      {tab === 'pools' ? <PoolsTab /> : null}
      {tab === 'intelligence' ? <IntelligenceTab /> : null}
      {tab === 'runs' ? <RunsTab set={set} /> : null}
      {run ? <RunPanel id={run} onClose={() => set({ run: null })} /> : null}
    </div>
  );
}

function RulesTab({ set }: { set: (next: Record<string, string | null>) => void }) {
  const t = useTranslations('automations');
  const router = useRouter();
  const params = useSearchParams();
  const status = params.get('status') ?? '';
  const entityType = params.get('entity') ?? '';
  const [text, setText] = useState('');
  const q = useDebounced(text.trim());
  const rules = useRules({
    ...(status ? { status } : {}),
    ...(entityType ? { entityType } : {}),
    ...(q ? { q } : {}),
  });
  const columns = useMemo((): ColumnDef<AutomationRuleRow>[] => {
    const column = (id: string, cell: (r: AutomationRuleRow) => React.ReactNode, size: number) => ({
      id,
      header: t(`columns.${id}`),
      meta: { label: t(`columns.${id}`) },
      cell: ({ row }: { row: { original: AutomationRuleRow } }) => cell(row.original),
      size,
    });
    return [
      column('name', (r) => <span className="truncate font-medium">{r.name}</span>, 260),
      column('entityType', (r) => t(`entities.${r.entityType}`), 130),
      column('trigger', (r) => (r.triggerType ? t(`triggers.${r.triggerType}`) : '—'), 200),
      column(
        'status',
        (r) => (
          <span className="flex items-center gap-2">
            <RuleStatusBadge status={r.status} />
            {r.pausedReason && r.status !== 'active' ? (
              <span className="text-ink-3 truncate text-xs">
                {t(`pausedReasons.${r.pausedReason}`)}
              </span>
            ) : null}
          </span>
        ),
        220,
      ),
      column('runs7d', (r) => r.runs7d, 100),
      column(
        'errors7d',
        (r) => (r.errors7d > 0 ? <Badge tone="danger">{r.errors7d}</Badge> : 0),
        100,
      ),
      column('lastRunAt', (r) => (r.lastRunAt ? <When iso={r.lastRunAt} /> : '—'), 130),
      column('owner', (r) => <Member member={r.owner} />, 160),
    ];
  }, [t]);
  return (
    <>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <Field label={t('filters.status')} className="w-44">
          <Select value={status} onChange={(e) => set({ status: e.target.value || null })}>
            <option value="">{t('filters.all')}</option>
            {(['draft', 'active', 'paused', 'errored'] as const).map((s) => (
              <option key={s} value={s}>
                {t(`ruleStatus.${s}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('filters.entity')} className="w-44">
          <Select value={entityType} onChange={(e) => set({ entity: e.target.value || null })}>
            <option value="">{t('filters.all')}</option>
            {ENTITIES.map((e) => (
              <option key={e} value={e}>
                {t(`entities.${e}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('search')} className="w-64">
          <Input type="search" value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
      </div>
      {rules.error && !rules.data ? (
        <LoadError error={rules.error} retry={rules.refetch} />
      ) : (
        <DataTable<AutomationRuleRow>
          caption={t('tabs.rules')}
          columns={columns}
          data={rules.data ?? []}
          getRowId={(r) => r.id}
          loading={rules.isPending}
          fill
          keyboard
          onRowClick={(r) => router.push(ruleHref(r.id))}
          empty={
            <EmptyState
              icon={Workflow}
              title={t(status || entityType || q ? 'empty.filtered' : 'empty.rules')}
              description={status || entityType || q ? undefined : t('empty.rulesHint')}
            />
          }
        />
      )}
    </>
  );
}

export function SequencesTab() {
  const t = useTranslations('automations');
  const router = useRouter();
  const list = useSequences();
  const columns = useMemo((): ColumnDef<SequenceRow>[] => {
    const column = (id: string, cell: (r: SequenceRow) => React.ReactNode, size: number) => ({
      id,
      header: t(`sequenceColumns.${id}`),
      meta: { label: t(`sequenceColumns.${id}`) },
      cell: ({ row }: { row: { original: SequenceRow } }) => cell(row.original),
      size,
    });
    return [
      column('name', (r) => <span className="truncate font-medium">{r.name}</span>, 260),
      column('entityType', (r) => t(`sequenceEntities.${r.entityType}`), 130),
      column('status', (r) => <RuleStatusBadge status={r.status} />, 120),
      column('stepCount', (r) => r.stepCount, 90),
      column('active', (r) => r.active, 100),
      column('completed', (r) => r.completed, 110),
      column('exitedByReply', (r) => r.exitedByReply, 130),
      column('exitedByConversion', (r) => r.exitedByConversion, 130),
      column('owner', (r) => <Member member={r.owner} />, 160),
    ];
  }, [t]);
  if (list.error && !list.data) return <LoadError error={list.error} retry={list.refetch} />;
  return (
    <DataTable<SequenceRow>
      caption={t('tabs.sequences')}
      columns={columns}
      data={list.data ?? []}
      getRowId={(r) => r.id}
      loading={list.isPending}
      fill
      keyboard
      onRowClick={(r) => router.push(sequenceHref(r.id))}
      empty={
        <EmptyState
          icon={ListOrdered}
          title={t('empty.sequences')}
          description={t('empty.sequencesHint')}
        />
      }
    />
  );
}

function RunsTab({ set }: { set: (next: Record<string, string | null>) => void }) {
  const t = useTranslations('automations');
  const params = useSearchParams();
  const status = params.get('status') ?? '';
  const ruleId = params.get('rule') ?? '';
  const rules = useRules();
  const list = useRuns({ ...(status ? { status } : {}), ...(ruleId ? { ruleId } : {}) });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const columns = useRunColumns();
  return (
    <>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <Field label={t('filters.rule')} className="w-64">
          <Select value={ruleId} onChange={(e) => set({ rule: e.target.value || null })}>
            <option value="">{t('filters.all')}</option>
            {(rules.data ?? []).map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('filters.status')} className="w-44">
          <Select value={status} onChange={(e) => set({ status: e.target.value || null })}>
            <option value="">{t('filters.all')}</option>
            {(['queued', 'running', 'succeeded', 'skipped', 'failed'] as const).map((s) => (
              <option key={s} value={s}>
                {t(`runStatus.${s}`)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {list.error && !list.data ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : (
        <DataTable<AutomationRunRow>
          caption={t('tabs.runs')}
          columns={columns}
          data={rows}
          getRowId={(r) => r.id}
          loading={list.isPending}
          fill
          keyboard
          onRowClick={(r) => set({ run: r.id })}
          hasMore={list.hasNextPage}
          loadingMore={list.isFetchingNextPage}
          onLoadMore={() => void list.fetchNextPage()}
          empty={<EmptyState icon={History} title={t('empty.runs')} />}
        />
      )}
    </>
  );
}

export function useRunColumns(): ColumnDef<AutomationRunRow>[] {
  const t = useTranslations('automations');
  return useMemo(() => {
    const column = (id: string, cell: (r: AutomationRunRow) => React.ReactNode, size: number) => ({
      id,
      header: t(`runColumns.${id}`),
      meta: { label: t(`runColumns.${id}`) },
      cell: ({ row }: { row: { original: AutomationRunRow } }) => cell(row.original),
      size,
    });
    return [
      column('createdAt', (r) => <When iso={r.createdAt} />, 130),
      column('rule', (r) => <span className="truncate font-medium">{r.rule.name}</span>, 220),
      column(
        'record',
        (r) =>
          r.record.restricted ? (
            <span className="text-ink-3">{t('restricted')}</span>
          ) : (
            r.record.name
          ),
        220,
      ),
      column('trigger', (r) => t(`triggerKinds.${r.triggerKind}`), 130),
      column(
        'status',
        (r) => (
          <span className="flex items-center gap-2">
            <RunStatusBadge status={r.status} />
            {r.skipReason ? (
              <span className="text-ink-3 truncate text-xs">
                {t(`skipReasons.${r.skipReason}`)}
              </span>
            ) : null}
          </span>
        ),
        240,
      ),
    ];
  }, [t]);
}

/** Detalle de una ejecución: pasos, resultados y errores; reintento de lo fallido. */
export function RunPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations('automations');
  const format = useFormat();
  const run = useRun(id);
  const retry = useRetryRun();
  const { showError } = useErrors();
  const r = run.data;
  return (
    <Drawer
      open
      onOpenChange={(open) => !open && onClose()}
      title={r ? r.rule.name : t('runTitle')}
      description={
        r ? t('runDescription', { version: r.versionNumber, depth: r.depth }) : undefined
      }
      footer={
        r?.can.retry ? (
          <Button
            icon={RotateCcw}
            loading={retry.isPending}
            onClick={() =>
              retry.mutate(id, {
                onSuccess: () => toast({ title: t('retried') }),
                onError: showError,
              })
            }
          >
            {t('retry')}
          </Button>
        ) : null
      }
    >
      {run.error ? <LoadError error={run.error} retry={run.refetch} /> : null}
      {r ? (
        <div className="space-y-4 text-sm">
          <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-2">
            <dt className="text-ink-3">{t('runColumns.status')}</dt>
            <dd className="flex items-center gap-2">
              <RunStatusBadge status={r.status} />
              {r.skipReason ? t(`skipReasons.${r.skipReason}`) : null}
            </dd>
            <dt className="text-ink-3">{t('runColumns.record')}</dt>
            <dd>{r.record.restricted ? t('restricted') : r.record.name}</dd>
            <dt className="text-ink-3">{t('runColumns.trigger')}</dt>
            <dd>{t(`triggerKinds.${r.triggerKind}`)}</dd>
            <dt className="text-ink-3">{t('runColumns.createdAt')}</dt>
            <dd>{format.dateTime(r.createdAt)}</dd>
            {r.error ? (
              <>
                <dt className="text-ink-3">{t('error')}</dt>
                <dd className="text-danger break-words">{r.error}</dd>
              </>
            ) : null}
          </dl>
          <div>
            <h3 className="mb-2 font-medium">{t('steps')}</h3>
            {r.steps.length === 0 ? (
              <p className="text-ink-3">{t('noSteps')}</p>
            ) : (
              <ol className="space-y-2">
                {r.steps.map((s) => (
                  <li key={s.index} className="border-line rounded-md border p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">
                        {s.index + 1}. {t(`actions.${s.actionType}`)}
                      </span>
                      <RunStatusBadge status={s.status} />
                    </div>
                    <p className="text-ink-3 mt-1 text-xs">
                      {s.finishedAt
                        ? format.dateTime(s.finishedAt)
                        : t('dueAt', { at: format.dateTime(s.dueAt) })}
                      {s.attempts > 1 ? ` · ${t('attempts', { count: s.attempts })}` : ''}
                    </p>
                    {typeof s.result?.reason === 'string' ? (
                      <p className="text-ink-2 mt-1 text-xs">
                        {t(`skipReasons.${s.result.reason}`)}
                      </p>
                    ) : null}
                    {s.error ? (
                      <p className="text-danger mt-1 break-words text-xs">{s.error}</p>
                    ) : null}
                  </li>
                ))}
              </ol>
            )}
          </div>
          <Link className="text-accent-ink text-sm underline" href={ruleHref(r.rule.id)}>
            {t('openRule')}
          </Link>
        </div>
      ) : null}
    </Drawer>
  );
}
