'use client';

import {
  ActivityType,
  AMOUNT_GOAL_METRICS,
  GOAL_FILTERS,
  GoalMetric,
  type CreateGoal,
  type Goal,
  type GoalPeriodType,
} from '@crm/contracts';
import { localDate } from '@crm/shared';
import {
  Banner,
  Button,
  Dialog,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Segmented,
  Select,
  Skeleton,
  Switch,
  toast,
} from '@crm/ui';
import { Plus, Target, X } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { MemberSelect, TeamSelect } from '@/components/customers/pickers';
import { LoadError } from '@/components/load-error';
import { DEAL_TYPES } from '@/components/opportunities/bits';
import { useSession } from '@/components/session';
import { knownNames } from '@/lib/customers';
import { useGoalMutations, useGoals } from '@/lib/goals';
import { usePipelines } from '@/lib/opportunities';
import { presetRange } from '@/lib/reports';
import { useErrors } from '@/lib/use-errors';
import { useLabel } from '@/lib/use-label';
import { GoalStatusBadge, ProgressBar, useGoalValue, usePeriodLabel } from './bits';

type Span = 'this_month' | 'this_quarter' | 'this_year';

/** Objetivos (M09): listado por período con avance, esperado, proyección y estado (K36–K38). */
export function GoalsPage() {
  const t = useTranslations('goals');
  const { me, can } = useSession();
  const org = me.organization;
  const today = localDate(new Date(), org.timezone);
  const [span, setSpan] = useState<Span>('this_month');
  const range = presetRange(span, today, org.weekStart, org.fiscalYearStartMonth);
  const goals = useGoals(range);
  const [creating, setCreating] = useState(false);
  const value = useGoalValue(goals.data?.baseCurrency ?? null);
  const period = usePeriodLabel();
  const data = goals.data;
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t('title')}
        description={t('subtitle')}
        actions={
          can('goals.create') ? (
            <Button icon={Plus} variant="primary" onClick={() => setCreating(true)}>
              {t('new')}
            </Button>
          ) : null
        }
      />
      <Segmented
        label={t('window')}
        value={span}
        onChange={setSpan}
        options={(['this_month', 'this_quarter', 'this_year'] as const).map((w) => ({
          value: w,
          label: t(`windows.${w}`),
        }))}
      />
      {goals.error && !data ? (
        <LoadError error={goals.error} retry={goals.refetch} />
      ) : !data ? (
        <Skeleton className="h-64" />
      ) : data.items.length === 0 ? (
        <EmptyState icon={Target} title={t('empty')} description={t('emptyHint')} />
      ) : (
        <>
          <p className="text-ink-3 text-xs">{t(`scope.${data.scope}`)}</p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="text-ink-2 border-line border-b text-left">
                  <th scope="col" className="py-2 pr-3 font-medium">
                    {t('columns.goal')}
                  </th>
                  <th scope="col" className="py-2 pr-3 font-medium">
                    {t('columns.assignee')}
                  </th>
                  <th scope="col" className="py-2 pr-3 text-right font-medium">
                    {t('columns.target')}
                  </th>
                  <th scope="col" className="py-2 pr-3 font-medium">
                    {t('columns.progress')}
                  </th>
                  <th scope="col" className="py-2 pr-3 text-right font-medium">
                    {t('columns.projection')}
                  </th>
                  <th scope="col" className="py-2 pr-3 font-medium">
                    {t('columns.status')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((g) => (
                  <tr key={g.id} className="border-line border-b align-top">
                    <td className="py-2 pr-3">
                      <Link href={`/reports/goals/${g.id}`} className="font-medium hover:underline">
                        {g.name}
                      </Link>
                      <p className="text-ink-3 text-xs">
                        {t(`metrics.${g.metric}`)} · {period(g)}
                        {g.recurring ? ` · ${t('recurring')}` : ''}
                      </p>
                    </td>
                    <td className="py-2 pr-3">
                      {g.assignee.name}
                      {g.assignee.type === 'team' ? (
                        <span className="text-ink-3 block text-xs">
                          {t(`attribution.${g.teamAttribution}`)}
                        </span>
                      ) : null}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">{value(g, g.targetBase)}</td>
                    <td className="py-2 pr-3">
                      <div className="flex flex-col gap-1">
                        <ProgressBar goal={g} />
                        <span className="text-ink-2 text-xs tabular-nums">
                          {t('actualOf', {
                            actual: value(g, g.actual),
                            expected: value(g, g.expected),
                          })}
                        </span>
                      </div>
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">{value(g, g.projection)}</td>
                    <td className="py-2 pr-3">
                      <GoalStatusBadge goal={g} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-ink-3 text-xs">{t('legend')}</p>
        </>
      )}
      {creating ? <GoalDialog onClose={() => setCreating(false)} /> : null}
    </div>
  );
}

/** Alta (asistente compacto): métrica, período, asignación, meta y filtros. */
export function GoalDialog({ onClose, goal }: { onClose: () => void; goal?: Goal }) {
  const t = useTranslations('goals');
  const tt = useTranslations('opportunities');
  const common = useTranslations('common');
  const { me } = useSession();
  const label = useLabel();
  const pipelines = usePipelines().filter((p) => !p.isArchived);
  const { create, update } = useGoalMutations();
  const { showError } = useErrors();
  const today = localDate(new Date(), me.organization.timezone);
  const [name, setName] = useState(goal?.name ?? '');
  const [metric, setMetric] = useState<GoalMetric>(goal?.metric ?? 'won_amount');
  const [periodType, setPeriodType] = useState<GoalPeriodType>(goal?.periodType ?? 'month');
  const [periodStart, setPeriodStart] = useState(goal?.periodStart ?? today);
  const [periodEnd, setPeriodEnd] = useState(goal?.periodEnd ?? today);
  const [target, setTarget] = useState(goal?.target ?? '');
  const [currency, setCurrency] = useState(goal?.currency ?? '');
  const [assigneeType, setAssigneeType] = useState<'member' | 'team'>('member');
  const [members, setMembers] = useState<{ memberId: string; target: string }[]>([]);
  const [teamId, setTeamId] = useState<string | null>(null);
  const [attribution, setAttribution] = useState<'record_team' | 'members'>('record_team');
  const [pipelineId, setPipelineId] = useState(goal?.filters.pipelineId ?? '');
  const [dealType, setDealType] = useState(goal?.filters.dealType ?? '');
  const [activityType, setActivityType] = useState(goal?.filters.activityType ?? '');
  const [recurring, setRecurring] = useState(goal?.recurring ?? false);
  const [busy, setBusy] = useState(false);
  const allowed = GOAL_FILTERS[metric] as readonly string[];
  const amount = AMOUNT_GOAL_METRICS.includes(metric);
  const filters = {
    ...(allowed.includes('pipelineId') && pipelineId ? { pipelineId } : {}),
    ...(allowed.includes('dealType') && dealType ? { dealType: dealType as 'new_business' } : {}),
    ...(allowed.includes('activityType') && activityType
      ? { activityType: activityType as 'call' }
      : {}),
  };
  const submit = async () => {
    setBusy(true);
    try {
      if (goal) {
        await update(goal.id, {
          name,
          target,
          currency: amount && currency ? currency : null,
          filters,
          recurring: periodType === 'custom' ? false : recurring,
          version: goal.version,
        });
      } else {
        const body: CreateGoal = {
          name,
          metric,
          periodType,
          periodStart,
          ...(periodType === 'custom' ? { periodEnd } : {}),
          target,
          ...(amount && currency ? { currency } : {}),
          assignee:
            assigneeType === 'member'
              ? {
                  type: 'member',
                  members: members.map((m) => ({
                    memberId: m.memberId,
                    ...(m.target ? { target: m.target } : {}),
                  })),
                }
              : { type: 'team', teamId: teamId ?? '', attribution },
          filters,
          recurring: periodType === 'custom' ? false : recurring,
        };
        await create(body);
      }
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
      title={goal ? t('edit') : t('new')}
      footer={
        <>
          <Button onClick={onClose}>{common('cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            {common('save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t('fields.name')} required>
          <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('fields.metric')} required>
          <Select
            value={metric}
            disabled={!!goal}
            onChange={(e) => setMetric(e.target.value as GoalMetric)}
          >
            {GoalMetric.options.map((m) => (
              <option key={m} value={m}>
                {t(`metrics.${m}`)}
              </option>
            ))}
          </Select>
        </Field>
        {!goal ? (
          <>
            <Segmented
              label={t('fields.period')}
              value={periodType}
              onChange={setPeriodType}
              options={(['month', 'quarter', 'year', 'custom'] as const).map((p) => ({
                value: p,
                label: t(`periods.${p}`),
              }))}
            />
            <div className="flex gap-2">
              <Field label={periodType === 'custom' ? t('fields.from') : t('fields.periodOf')}>
                <Input
                  type="date"
                  value={periodStart}
                  onChange={(e) => setPeriodStart(e.target.value)}
                />
              </Field>
              {periodType === 'custom' ? (
                <Field label={t('fields.to')}>
                  <Input
                    type="date"
                    value={periodEnd}
                    onChange={(e) => setPeriodEnd(e.target.value)}
                  />
                </Field>
              ) : null}
            </div>
            <Segmented
              label={t('fields.assignee')}
              value={assigneeType}
              onChange={setAssigneeType}
              options={[
                { value: 'member', label: t('assignees.member') },
                { value: 'team', label: t('assignees.team') },
              ]}
            />
            {assigneeType === 'member' ? (
              <div className="space-y-2">
                {members.map((m, i) => (
                  <div key={m.memberId} className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-sm">
                      {knownNames.get(m.memberId) ?? '…'}
                    </span>
                    <Input
                      className="w-36"
                      inputMode="decimal"
                      aria-label={t('fields.ownTarget')}
                      placeholder={t('fields.sameTarget')}
                      value={m.target}
                      onChange={(e) =>
                        setMembers(
                          members.map((x, j) => (j === i ? { ...x, target: e.target.value } : x)),
                        )
                      }
                    />
                    <Button
                      variant="tertiary"
                      size="sm"
                      icon={X}
                      aria-label={t('fields.remove')}
                      onClick={() => setMembers(members.filter((_, j) => j !== i))}
                    />
                  </div>
                ))}
                {members.length < 50 ? (
                  <MemberSelect
                    value={null}
                    placeholder={t('fields.addMember')}
                    onChange={(id) => {
                      if (!id || members.some((m) => m.memberId === id)) return;
                      setMembers([...members, { memberId: id, target: '' }]);
                    }}
                  />
                ) : null}
              </div>
            ) : (
              <>
                <Field label={t('assignees.team')} required>
                  <TeamSelect value={teamId} onChange={setTeamId} />
                </Field>
                <Field label={t('fields.attribution')} hint={t(`attributionHints.${attribution}`)}>
                  <Select
                    value={attribution}
                    onChange={(e) => setAttribution(e.target.value as 'record_team' | 'members')}
                  >
                    <option value="record_team">{t('attribution.record_team')}</option>
                    <option value="members">{t('attribution.members')}</option>
                  </Select>
                </Field>
              </>
            )}
          </>
        ) : null}
        <div className="flex gap-2">
          <Field label={t('fields.target')} required>
            <Input inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} />
          </Field>
          {amount ? (
            <Field label={t('fields.currency')} hint={t('currencyHint')}>
              <Input
                className="w-24"
                maxLength={3}
                placeholder={me.organization.baseCurrency ?? ''}
                value={currency}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
              />
            </Field>
          ) : null}
        </div>
        {allowed.includes('pipelineId') ? (
          <div className="flex gap-2">
            <Field label={tt('fields.pipeline')}>
              <Select value={pipelineId} onChange={(e) => setPipelineId(e.target.value)}>
                <option value="">{tt('allPipelines')}</option>
                {pipelines.map((p) => (
                  <option key={p.id} value={p.id}>
                    {label(p.name)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={tt('fields.dealType')}>
              <Select value={dealType} onChange={(e) => setDealType(e.target.value)}>
                <option value="">{t('allDealTypes')}</option>
                {DEAL_TYPES.map((d) => (
                  <option key={d} value={d}>
                    {tt(`dealTypes.${d}`)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        ) : null}
        {allowed.includes('activityType') ? (
          <Field label={t('fields.activityType')}>
            <Select value={activityType} onChange={(e) => setActivityType(e.target.value)}>
              <option value="">{t('allActivityTypes')}</option>
              {ActivityType.options.map((a) => (
                <option key={a} value={a}>
                  {t(`activityTypes.${a}`)}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        {periodType !== 'custom' ? (
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={recurring} onCheckedChange={setRecurring} />
            {t('fields.recurring')}
          </label>
        ) : null}
        {goal ? <Banner tone="info">{t('editHint')}</Banner> : null}
      </div>
    </Dialog>
  );
}
