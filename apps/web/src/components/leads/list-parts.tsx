'use client';

import {
  BULK_LIMIT,
  LEAD_FILTERS,
  LeadPriority,
  type BulkLeads,
  type BulkResult,
  isFilterGroup,
  type FilterCondition,
  type FilterItem,
  type LeadRow,
} from '@crm/contracts';
import {
  Button,
  ConfirmDialog,
  Dialog,
  Field,
  FilterBar,
  IconButton,
  Menu,
  MenuItem,
  MultiSelect,
  toast,
  type ColumnDef,
  type FilterFieldDef,
} from '@crm/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Ban, ChevronDown, Shuffle, Trash2, UserRoundPen, X } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { ContactLink, Member, NextActivity, When } from '@/components/customers/bits';
import { useCustomColumns } from '@/components/customers/custom-fields';
import { OwnerFacet, useCustomFilterFields, useFilterTools } from '@/components/customers/filters';
import { MemberSelect, TeamSelect, tagOptions } from '@/components/customers/pickers';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { knownNames, useLookups } from '@/lib/customers';
import { countryOptions } from '@/lib/intl';
import { PriorityBadge } from '@/components/intelligence/bits';
import { leadHref, refreshLeads, useLeadStatuses } from '@/lib/leads';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';
import { useLabel } from '@/lib/use-label';
import { daysInStatus, isActive, LeadStatusBadge, Uncontacted } from './bits';
import { DisqualifyDialog } from './dialogs';

type Column = ColumnDef<LeadRow>;

/** Columnas del listado (docs/ux-ui.md §7.3). */
export function useLeadColumns(): Column[] {
  const t = useTranslations('leads');
  const label = useLabel();
  const format = useFormat();
  const { data: lookups } = useLookups();
  const custom = useCustomColumns<LeadRow>('lead');
  return useMemo(() => {
    const column = (
      id: string,
      cell: (row: LeadRow) => React.ReactNode,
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
    const source = (id: string | null) =>
      lookups?.lists.lead_source?.find((v) => v.id === id)?.label;
    return [
      column(
        'name',
        (r) => (
          <span className="flex min-w-0 items-center gap-2">
            <Link href={leadHref(r.id)} className="hover:text-accent-ink truncate hover:underline">
              {r.name}
            </Link>
            <Uncontacted lead={r} />
          </span>
        ),
        { enableSorting: true, enableHiding: false, size: 260 },
      ),
      column('companyName', (r) => r.companyName, { size: 180 }),
      column('email', (r) => (r.email ? <ContactLink type="email" value={r.email} /> : null), {
        size: 200,
      }),
      column('phone', (r) => (r.phone ? <ContactLink type="phone" value={r.phone} /> : null), {
        size: 150,
      }),
      column(
        'sourceId',
        (r) => {
          const found = source(r.sourceId);
          return found ? label(found) : null;
        },
        { size: 140 },
      ),
      column('statusId', (r) => <LeadStatusBadge statusId={r.statusId} />, { size: 160 }),
      column('score', (r) => <PriorityBadge lead={r} />, { enableSorting: true, size: 130 }),
      column('owner', (r) => <Member member={r.owner} />, { size: 180 }),
      column('team', (r) => r.team?.name, { size: 140 }),
      column('createdAt', (r) => <When iso={r.createdAt} />, { enableSorting: true, size: 130 }),
      column(
        'lastInteractionAt',
        (r) => (r.lastInteractionAt ? <When iso={r.lastInteractionAt} /> : null),
        {
          enableSorting: true,
          size: 150,
        },
      ),
      column(
        'nextActivityAt',
        (r) => (r.nextActivityAt ? <NextActivity iso={r.nextActivityAt} /> : null),
        {
          enableSorting: true,
          size: 150,
        },
      ),
      column('daysInStatus', (r) => format.number(daysInStatus(r)), { size: 110 }),
      column('city', (r) => r.city, { size: 140 }),
      ...custom,
    ];
  }, [t, label, format, lookups, custom]);
}

const FACETS = ['statusId', 'ownerId', 'sourceId'];
const isFacet = (c: FilterItem): c is FilterCondition =>
  !isFilterGroup(c) && c.op === 'eq' && FACETS.includes(c.field);

/** Filtros del listado: estado, responsable y fuente a la vista; el resto, en "Filtro". */
export function LeadFilters({
  q,
  onSearch,
  filters,
  onChange,
}: {
  q: string;
  onSearch: (q: string) => void;
  filters: FilterItem[];
  onChange: (filters: FilterItem[]) => void;
}) {
  const t = useTranslations();
  const label = useLabel();
  const { data: lookups } = useLookups();
  const statuses = useLeadStatuses();
  const fields = useLeadFilterFields();
  const facets = filters.filter(isFacet);
  const rest = filters.filter((c) => !isFacet(c));
  const facet = (field: string) =>
    [facets.find((c) => c.field === field)?.value ?? []].flat() as string[];
  const setFacet = (field: string) => (value: string[]) =>
    onChange([
      ...filters.filter((c) => !(isFacet(c) && c.field === field)),
      ...(value.length > 0 ? [{ field, op: 'eq' as const, value }] : []),
    ]);
  const statusOptions = statuses
    .filter((s) => !s.isArchived)
    .map((s) => ({ value: s.id, label: label(s.name) }));
  const sources = (lookups?.lists.lead_source ?? []).map((v) => ({
    value: v.id,
    label: label(v.label),
  }));

  return (
    <FilterBar
      search={q}
      onSearch={onSearch}
      searchLabel={t('leads.search')}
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
        facet={t('leads.columns.statusId')}
        options={statusOptions}
        value={facet('statusId')}
        onChange={setFacet('statusId')}
      />
      <OwnerFacet value={facet('ownerId')} onChange={setFacet('ownerId')} />
      <MultiSelect
        facet={t('leads.columns.sourceId')}
        options={sources}
        value={facet('sourceId')}
        onChange={setFacet('sourceId')}
      />
      {filters.length > 0 ? (
        <Button variant="tertiary" onClick={() => onChange([])}>
          {t('filters.clear')}
        </Button>
      ) : null}
    </FilterBar>
  );
}

/** Campos del filtro de leads; también dan los nombres de los grupos de la tabla. */
export function useLeadFilterFields(): FilterFieldDef[] {
  const t = useTranslations();
  const label = useLabel();
  const { locale } = useFormat();
  const { data: lookups } = useLookups();
  const statuses = useLeadStatuses();
  const { operators, formatValue, member } = useFilterTools();
  const custom = useCustomFilterFields(['lead']);
  return useMemo((): FilterFieldDef[] => {
    const options: Partial<Record<keyof typeof LEAD_FILTERS, FilterFieldDef['options']>> = {
      statusId: statuses
        .filter((s) => !s.isArchived)
        .map((s) => ({ value: s.id, label: label(s.name) })),
      sourceId: (lookups?.lists.lead_source ?? []).map((v) => ({
        value: v.id,
        label: label(v.label),
      })),
      disqualifyReasonId: (lookups?.lists.disqualify_reason ?? []).map((v) => ({
        value: v.id,
        label: label(v.label),
      })),
      teamId: lookups?.teams.map((x) => ({ value: x.id, label: x.name })),
      tagId: tagOptions(lookups?.tags),
      countryCode: countryOptions(locale),
      priority: LeadPriority.options.map((p) => ({
        value: p,
        label: t(`intelligence.priority.${p}`),
      })),
    };
    const columnOf: Record<string, string> = { ownerId: 'owner', teamId: 'team', tagId: 'tags' };
    const native = Object.entries(LEAD_FILTERS).map(([field, type]) => ({
      field,
      label: t(`leads.columns.${columnOf[field] ?? field}`),
      operators: operators(type),
      input: type,
      options: options[field as keyof typeof LEAD_FILTERS],
      format: formatValue(type),
      ...(field === 'ownerId' ? member : {}),
    }));
    return [...native, ...custom];
  }, [t, label, locale, lookups, statuses, operators, formatValue, member, custom]);
}

type Action = BulkLeads['action'];

/** Acciones sobre los leads elegidos. Cada uno comprueba su permiso en la API. */
export function LeadBulkActions({ rows, clear }: { rows: LeadRow[]; clear: () => void }) {
  const t = useTranslations('leads.bulk');
  const label = useLabel();
  const client = useQueryClient();
  const { can } = useSession();
  const { showError } = useErrors();
  const statuses = useLeadStatuses().filter((s) => isActive(s) && !s.isArchived);
  const [dialog, setDialog] = useState<'assign' | 'distribute' | 'disqualify' | 'delete' | null>(
    null,
  );
  const count = rows.length;
  const ids = rows.map((r) => r.id);
  const run = useMutation({
    mutationFn: (action: Action) =>
      api<BulkResult>('leads/bulk', { method: 'POST', body: { ids, action } }),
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
    onSettled: () => refreshLeads(client),
  });
  if (count > BULK_LIMIT)
    return <span className="text-ink-2 text-sm">{t('limit', { max: BULK_LIMIT })}</span>;

  return (
    <>
      {can('leads.assign') ? (
        <>
          <Button icon={UserRoundPen} onClick={() => setDialog('assign')}>
            {t('assign')}
          </Button>
          <Button icon={Shuffle} onClick={() => setDialog('distribute')}>
            {t('distribute')}
          </Button>
        </>
      ) : null}
      {can('leads.edit') ? (
        <>
          <Menu
            align="start"
            trigger={
              <Button>
                {t('status')}
                <ChevronDown size={14} strokeWidth={1.5} aria-hidden />
              </Button>
            }
          >
            {statuses.map((s) => (
              <MenuItem key={s.id} onSelect={() => run.mutate({ type: 'status', statusId: s.id })}>
                {label(s.name)}
              </MenuItem>
            ))}
          </Menu>
          <Button icon={Ban} onClick={() => setDialog('disqualify')}>
            {t('disqualify')}
          </Button>
        </>
      ) : null}
      {can('leads.delete') ? (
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
      {dialog === 'distribute' ? (
        <DistributeDialog
          count={count}
          saving={run.isPending}
          onClose={() => setDialog(null)}
          onSave={run.mutate}
        />
      ) : null}
      {dialog === 'disqualify' ? (
        <DisqualifyDialog
          leads={ids.map((id) => ({ id }))}
          onClose={() => setDialog(null)}
          onDone={clear}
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

function AssignDialog({ count, saving, onClose, onSave }: DialogProps) {
  const t = useTranslations();
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [teamId, setTeamId] = useState<string | null>(null);
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('leads.bulk.assignTitle', { count })}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="primary"
            loading={saving}
            disabled={!ownerId && !teamId}
            onClick={() =>
              onSave({
                type: 'assign',
                ...(ownerId ? { ownerId } : {}),
                ...(teamId ? { teamId } : {}),
              })
            }
          >
            {t('leads.bulk.assignAction', { count })}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('leads.columns.owner')}>
          <MemberSelect clearable value={ownerId} onChange={setOwnerId} />
        </Field>
        <Field label={t('leads.columns.team')}>
          <TeamSelect value={teamId} onChange={setTeamId} />
        </Field>
      </div>
    </Dialog>
  );
}

/** Reparte en partes iguales, en el orden del listado, entre las personas elegidas. */
function DistributeDialog({ count, saving, onClose, onSave }: DialogProps) {
  const t = useTranslations();
  const { me } = useSession();
  const [members, setMembers] = useState<string[]>([]);
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('leads.bulk.distributeTitle', { count })}
      description={t('leads.bulk.distributeBody')}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="primary"
            loading={saving}
            disabled={members.length < 2}
            onClick={() => onSave({ type: 'distribute', memberIds: members })}
          >
            {t('leads.bulk.distributeAction', { count, people: members.length })}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {members.length > 0 ? (
          <ul className="flex flex-wrap gap-1.5">
            {members.map((id) => (
              <li
                key={id}
                className="bg-muted inline-flex h-7 items-center gap-1 rounded-sm px-2 text-sm"
              >
                {id === me.member.id ? t('filters.me') : (knownNames.get(id) ?? '…')}
                <IconButton
                  icon={X}
                  size="sm"
                  label={`${t('ui.remove')}: ${knownNames.get(id) ?? ''}`}
                  onClick={() => setMembers(members.filter((m) => m !== id))}
                />
              </li>
            ))}
          </ul>
        ) : null}
        <Field label={t('leads.bulk.addMember')}>
          <MemberSelect
            value={null}
            onPick={(m) => knownNames.set(m.id, m.name)}
            onChange={(id) => id && !members.includes(id) && setMembers([...members, id])}
          />
        </Field>
      </div>
    </Dialog>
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
