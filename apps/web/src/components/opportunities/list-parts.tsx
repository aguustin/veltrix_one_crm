'use client';

import {
  BULK_LIMIT,
  OPPORTUNITY_FILTERS,
  type BulkOpportunities,
  type BulkResult,
  isFilterGroup,
  type FilterCondition,
  type FilterItem,
  type OpportunityRow,
} from '@crm/contracts';
import {
  Button,
  ConfirmDialog,
  Dialog,
  Field,
  FilterBar,
  Input,
  Menu,
  MenuItem,
  MultiSelect,
  toast,
  type ColumnDef,
  type FilterFieldDef,
} from '@crm/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, ChevronDown, Tags as TagsIcon, Trash2, UserRoundPen } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { CustomerLink, Member, NextActivity, When } from '@/components/customers/bits';
import { useCustomColumns } from '@/components/customers/custom-fields';
import { OwnerFacet, useCustomFilterFields, useFilterTools } from '@/components/customers/filters';
import { MemberSelect, TagSelect, TeamSelect, tagOptions } from '@/components/customers/pickers';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { useLookups } from '@/lib/customers';
import {
  openStages,
  opportunityHref,
  refreshOpportunities,
  usePipelines,
} from '@/lib/opportunities';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';
import { useLabel } from '@/lib/use-label';
import { Amount, DEAL_TYPES, daysInStage, Signals, StageBadge } from './bits';

type Column = ColumnDef<OpportunityRow>;

/** Columnas de la tabla (docs/ux-ui.md §7.4). */
export function useOpportunityColumns(): Column[] {
  const t = useTranslations('opportunities');
  const label = useLabel();
  const format = useFormat();
  const { data: lookups } = useLookups();
  const custom = useCustomColumns<OpportunityRow>('opportunity');
  return useMemo(() => {
    const column = (
      id: string,
      cell: (row: OpportunityRow) => React.ReactNode,
      rest: Partial<Column> & { size?: number } = {},
    ): Column => {
      const name = t(`columns.${id}`);
      return {
        id,
        header: name,
        enableSorting: false,
        cell: ({ row }) => cell(row.original),
        ...rest,
        meta: { label: name },
      } as Column;
    };
    const listValue = (list: 'lead_source' | 'lost_reason', id: string | null) => {
      const found = lookups?.lists[list]?.find((v) => v.id === id);
      return found ? label(found.label) : null;
    };
    return [
      column(
        'name',
        (r) => (
          <span className="flex min-w-0 items-center gap-2">
            <Link
              href={opportunityHref(r.id)}
              className="hover:text-accent-ink truncate hover:underline"
            >
              {r.name}
            </Link>
            <Signals row={r} />
          </span>
        ),
        { enableSorting: true, enableHiding: false, size: 280 },
      ),
      column('party', (r) => <CustomerLink customer={r.party} />, { size: 200 }),
      column('stageId', (r) => <StageBadge stageId={r.stageId} />, { size: 170 }),
      column('amount', (r) => <Amount row={r} />, { enableSorting: true, size: 150 }),
      column('probability', (r) => format.percent(r.probability), { size: 100 }),
      column(
        'expectedCloseDate',
        (r) => (r.expectedCloseDate ? format.day(r.expectedCloseDate) : null),
        { enableSorting: true, size: 140 },
      ),
      column('owner', (r) => <Member member={r.owner} />, { size: 180 }),
      column('team', (r) => r.team?.name, { size: 140 }),
      column('dealType', (r) => t(`dealTypes.${r.dealType}`), { size: 140 }),
      column('sourceId', (r) => listValue('lead_source', r.sourceId), { size: 140 }),
      column('daysInStage', (r) => (r.status === 'open' ? format.number(daysInStage(r)) : null), {
        size: 110,
      }),
      column(
        'nextActivityAt',
        (r) => (r.nextActivityAt ? <NextActivity iso={r.nextActivityAt} /> : null),
        { enableSorting: true, size: 150 },
      ),
      column(
        'lastInteractionAt',
        (r) => (r.lastInteractionAt ? <When iso={r.lastInteractionAt} /> : null),
        { enableSorting: true, size: 150 },
      ),
      column('closedAt', (r) => (r.closedAt ? format.date(r.closedAt) : null), {
        enableSorting: true,
        size: 130,
      }),
      column('lostReasonId', (r) => listValue('lost_reason', r.lostReasonId), { size: 160 }),
      column('createdAt', (r) => <When iso={r.createdAt} />, { enableSorting: true, size: 130 }),
      ...custom,
    ];
  }, [t, label, format, lookups, custom]);
}

const FACETS = ['stageId', 'ownerId', 'dealType'];
const isFacet = (c: FilterItem): c is FilterCondition =>
  !isFilterGroup(c) && c.op === 'eq' && FACETS.includes(c.field);

/** Campos del filtro de oportunidades; también dan los nombres de los grupos de la tabla. */
export function useOpportunityFilterFields(pipelineId: string | null): FilterFieldDef[] {
  const t = useTranslations();
  const label = useLabel();
  const { data: lookups } = useLookups();
  const pipelines = usePipelines();
  const { operators, formatValue, member } = useFilterTools();
  const custom = useCustomFilterFields(['opportunity']);
  const stageOptions = pipelines
    .filter((p) => (pipelineId ? p.id === pipelineId : !p.isArchived))
    .flatMap((p) =>
      p.stages
        .filter((s) => !s.isArchived)
        .map((s) => ({
          value: s.id,
          label: pipelineId ? label(s.name) : `${label(p.name)} · ${label(s.name)}`,
        })),
    );
  const dealTypes = DEAL_TYPES.map((d) => ({ value: d, label: t(`opportunities.dealTypes.${d}`) }));
  const list = (key: 'lead_source' | 'lost_reason') =>
    (lookups?.lists[key] ?? []).map((v) => ({ value: v.id, label: label(v.label) }));

  return useMemo((): FilterFieldDef[] => {
    const options: Partial<Record<keyof typeof OPPORTUNITY_FILTERS, FilterFieldDef['options']>> = {
      stageId: stageOptions,
      dealType: dealTypes,
      sourceId: list('lead_source'),
      lostReasonId: list('lost_reason'),
      teamId: lookups?.teams.map((x) => ({ value: x.id, label: x.name })),
      tagId: tagOptions(lookups?.tags),
      currency: (lookups?.currencies ?? []).map((c) => ({ value: c, label: c })),
      atRisk: [
        { value: 'true', label: t('common.yes') },
        { value: 'false', label: t('common.no') },
      ],
    };
    const columnOf: Record<string, string> = {
      ownerId: 'owner',
      teamId: 'team',
      tagId: 'tags',
      partyId: 'party',
      stageEnteredAt: 'stageEnteredAt',
    };
    const native = Object.entries(OPPORTUNITY_FILTERS)
      .filter(([field]) => field !== 'partyId')
      .map(([field, type]) => ({
        field,
        label: t(`opportunities.columns.${columnOf[field] ?? field}`),
        operators: operators(type),
        input: type === 'boolean' ? ('select' as const) : type,
        options: options[field as keyof typeof OPPORTUNITY_FILTERS],
        format: formatValue(type),
        ...(field === 'ownerId' ? member : {}),
      }));
    return [...native, ...custom];
    // Las opciones se recalculan con lookups y el idioma.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, lookups, pipelines, pipelineId, operators, formatValue, member, custom]);
}

/** Etapa, responsable y tipo a la vista; el resto, en "Filtro". */
export function OpportunityFilters({
  pipelineId,
  q,
  onSearch,
  filters,
  onChange,
}: {
  pipelineId: string | null;
  q: string;
  onSearch: (q: string) => void;
  filters: FilterItem[];
  onChange: (filters: FilterItem[]) => void;
}) {
  const t = useTranslations();
  const label = useLabel();
  const pipelines = usePipelines();
  const fields = useOpportunityFilterFields(pipelineId);
  const facets = filters.filter(isFacet);
  const rest = filters.filter((c) => !isFacet(c));
  const facet = (field: string) =>
    [facets.find((c) => c.field === field)?.value ?? []].flat() as string[];
  const setFacet = (field: string) => (value: string[]) =>
    onChange([
      ...filters.filter((c) => !(isFacet(c) && c.field === field)),
      ...(value.length > 0 ? [{ field, op: 'eq' as const, value }] : []),
    ]);
  const stageOptions = pipelines
    .filter((p) => (pipelineId ? p.id === pipelineId : !p.isArchived))
    .flatMap((p) =>
      p.stages
        .filter((s) => !s.isArchived)
        .map((s) => ({
          value: s.id,
          label: pipelineId ? label(s.name) : `${label(p.name)} · ${label(s.name)}`,
        })),
    );
  const dealTypes = DEAL_TYPES.map((d) => ({ value: d, label: t(`opportunities.dealTypes.${d}`) }));
  return (
    <FilterBar
      search={q}
      onSearch={onSearch}
      searchLabel={t('opportunities.search')}
      fields={fields}
      conditions={rest}
      onChange={(next) => onChange([...facets, ...(next as FilterItem[])])}
      labels={{
        field: t('filters.field'),
        operator: t('filters.operator'),
        value: t('filters.value'),
      }}
    >
      <MultiSelect
        facet={t('opportunities.columns.stageId')}
        options={stageOptions}
        value={facet('stageId')}
        onChange={setFacet('stageId')}
      />
      <OwnerFacet value={facet('ownerId')} onChange={setFacet('ownerId')} />
      <MultiSelect
        facet={t('opportunities.columns.dealType')}
        options={dealTypes}
        value={facet('dealType')}
        onChange={setFacet('dealType')}
      />
      {filters.length > 0 ? (
        <Button variant="tertiary" onClick={() => onChange([])}>
          {t('filters.clear')}
        </Button>
      ) : null}
    </FilterBar>
  );
}

type Action = BulkOpportunities['action'];

/** Acciones sobre las elegidas. Cada una comprueba su permiso en la API. */
export function OpportunityBulkActions({
  rows,
  clear,
}: {
  rows: OpportunityRow[];
  clear: () => void;
}) {
  const t = useTranslations('opportunities.bulk');
  const label = useLabel();
  const client = useQueryClient();
  const { can } = useSession();
  const { showError } = useErrors();
  const pipelines = usePipelines();
  const [dialog, setDialog] = useState<'assign' | 'date' | 'tags' | 'delete' | null>(null);
  const count = rows.length;
  const ids = rows.map((r) => r.id);
  // Cambiar de etapa sólo tiene sentido si todas son del mismo pipeline.
  const pipelineIds = [...new Set(rows.map((r) => r.pipelineId))];
  const samePipeline =
    pipelineIds.length === 1 ? pipelines.find((p) => p.id === pipelineIds[0]) : undefined;
  const run = useMutation({
    mutationFn: (action: Action) =>
      api<BulkResult>('opportunities/bulk', { method: 'POST', body: { ids, action } }),
    onSuccess: ({ done, failed }, action) => {
      setDialog(null);
      clear();
      toast({
        title: t(`done.${action.type}`, { count: done.length }),
        ...(failed.length > 0
          ? {
              description: failureText(t, failed),
            }
          : {}),
      });
    },
    onError: showError,
    onSettled: () => refreshOpportunities(client),
  });
  if (count > BULK_LIMIT)
    return <span className="text-ink-2 text-sm">{t('limit', { max: BULK_LIMIT })}</span>;

  return (
    <>
      {can('opportunities.assign') ? (
        <Button icon={UserRoundPen} onClick={() => setDialog('assign')}>
          {t('assign')}
        </Button>
      ) : null}
      {can('opportunities.edit') ? (
        <>
          {samePipeline ? (
            <Menu
              align="start"
              trigger={
                <Button>
                  {t('stage')}
                  <ChevronDown size={14} strokeWidth={1.5} aria-hidden />
                </Button>
              }
            >
              {openStages(samePipeline).map((s) => (
                <MenuItem key={s.id} onSelect={() => run.mutate({ type: 'stage', stageId: s.id })}>
                  {label(s.name)}
                </MenuItem>
              ))}
            </Menu>
          ) : null}
          <Button icon={CalendarDays} onClick={() => setDialog('date')}>
            {t('closeDate')}
          </Button>
          <Button icon={TagsIcon} onClick={() => setDialog('tags')}>
            {t('tags')}
          </Button>
        </>
      ) : null}
      {can('opportunities.delete') ? (
        <Button icon={Trash2} onClick={() => setDialog('delete')}>
          {t('delete')}
        </Button>
      ) : null}

      {dialog === 'assign' ? (
        <AssignDialog
          count={count}
          saving={run.isPending}
          onClose={() => setDialog(null)}
          onSave={run.mutate}
        />
      ) : null}
      {dialog === 'date' ? (
        <CloseDateDialog
          count={count}
          saving={run.isPending}
          onClose={() => setDialog(null)}
          onSave={run.mutate}
        />
      ) : null}
      {dialog === 'tags' ? (
        <TagsDialog
          count={count}
          saving={run.isPending}
          onClose={() => setDialog(null)}
          onSave={run.mutate}
        />
      ) : null}
      <ConfirmDialog
        open={dialog === 'delete'}
        onOpenChange={(open) => !open && setDialog(null)}
        title={t('deleteTitle', { count })}
        description={t('deleteBody')}
        confirmLabel={t('deleteAction', { count })}
        danger
        loading={run.isPending}
        onConfirm={() => run.mutate({ type: 'delete' })}
      />
    </>
  );
}

interface DialogProps {
  count: number;
  saving: boolean;
  onClose: () => void;
  onSave: (action: Action) => void;
}

function BulkDialog({
  title,
  count,
  saving,
  ready,
  onClose,
  onConfirm,
  children,
}: {
  title: string;
  count: number;
  saving: boolean;
  ready: boolean;
  onClose: () => void;
  onConfirm: () => void;
  children: React.ReactNode;
}) {
  const t = useTranslations();
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={title}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button variant="primary" loading={saving} disabled={!ready} onClick={onConfirm}>
            {t('opportunities.bulk.apply', { count })}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">{children}</div>
    </Dialog>
  );
}

function AssignDialog({ count, saving, onClose, onSave }: DialogProps) {
  const t = useTranslations('opportunities');
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [teamId, setTeamId] = useState<string | null>(null);
  return (
    <BulkDialog
      title={t('bulk.assignTitle', { count })}
      count={count}
      saving={saving}
      ready={Boolean(ownerId || teamId)}
      onClose={onClose}
      onConfirm={() =>
        onSave({ type: 'assign', ...(ownerId ? { ownerId } : {}), ...(teamId ? { teamId } : {}) })
      }
    >
      <Field label={t('columns.owner')}>
        <MemberSelect clearable value={ownerId} onChange={setOwnerId} />
      </Field>
      <Field label={t('columns.team')}>
        <TeamSelect value={teamId} onChange={setTeamId} />
      </Field>
    </BulkDialog>
  );
}

function CloseDateDialog({ count, saving, onClose, onSave }: DialogProps) {
  const t = useTranslations('opportunities');
  const [date, setDate] = useState('');
  return (
    <BulkDialog
      title={t('bulk.closeDateTitle', { count })}
      count={count}
      saving={saving}
      ready
      onClose={onClose}
      onConfirm={() => onSave({ type: 'close_date', expectedCloseDate: date || null })}
    >
      <Field label={t('fields.expectedCloseDate')} hint={t('bulk.closeDateHint')}>
        <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
    </BulkDialog>
  );
}

function TagsDialog({ count, saving, onClose, onSave }: DialogProps) {
  const t = useTranslations('opportunities');
  const [add, setAdd] = useState<string[]>([]);
  const [remove, setRemove] = useState<string[]>([]);
  return (
    <BulkDialog
      title={t('bulk.tagsTitle', { count })}
      count={count}
      saving={saving}
      ready={add.length + remove.length > 0}
      onClose={onClose}
      onConfirm={() => onSave({ type: 'tags', add, remove })}
    >
      <Field label={t('bulk.addTags')}>
        <TagSelect value={add} onChange={setAdd} />
      </Field>
      <Field label={t('bulk.removeTags')}>
        <TagSelect value={remove} onChange={setRemove} />
      </Field>
    </BulkDialog>
  );
}

/** Los que fallaron por campos obligatorios se cuentan aparte: se resuelven completándolos. */
function failureText(
  t: (key: string, values: { count: number }) => string,
  failed: { code: string }[],
): string {
  const required = failed.filter((f) => f.code === 'required_fields').length;
  const other = failed.length - required;
  return [
    ...(other > 0 ? [t('failed', { count: other })] : []),
    ...(required > 0 ? [t('failedRequired', { count: required })] : []),
  ].join(' ');
}
