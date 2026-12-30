'use client';

import type { OpportunityDto, StageHistoryEntry } from '@crm/contracts';
import {
  Banner,
  Button,
  buttonClass,
  EmptyState,
  Field,
  IconButton,
  InlineEdit,
  Input,
  Menu,
  MenuItem,
  MenuSeparator,
  Select,
  Skeleton,
  Tabs,
  cn,
  toast,
  type TabItem,
} from '@crm/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Check,
  Copy,
  Ellipsis,
  RotateCcw,
  SearchX,
  Star,
  ThumbsDown,
  Trash2,
  Trophy,
  UserRoundPen,
  Users,
  Workflow,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';
import { OpportunityHandoffs } from '@/components/ecosystem/handoffs';
import { NextActions, RiskBanner } from '@/components/intelligence/bits';
import { Composer } from '@/components/activities/composer';
import { ContactLink, CustomerLink, Member, Tags } from '@/components/customers/bits';
import { serviceHref } from '@/lib/renewals';
import { History } from '@/components/customers/history';
import { CustomerSelect, ListSelect, TagSelect } from '@/components/customers/pickers';
import { Timeline } from '@/components/customers/timeline';
import { LoadError } from '@/components/load-error';
import { RecordProposals } from '@/components/proposals/record-tab';
import { useSession } from '@/components/session';
import { api, ApiError } from '@/lib/client-api';
import { knownNames, refreshCustomers, useLookups } from '@/lib/customers';
import {
  openStages,
  opportunityHref,
  refreshOpportunities,
  useOpportunity,
  useOpportunityAction,
  usePipelines,
  useStageOf,
} from '@/lib/opportunities';
import type { RecordTarget } from '@/lib/records';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';
import { CustomInlineField, useCustomFields } from '@/components/customers/custom-fields';
import {
  defaultSections,
  LayoutSections,
  PlainSection,
  useFormLayout,
} from '@/components/form-layout';
import { customRef } from '@/lib/requirements';
import { useLabel } from '@/lib/use-label';
import { Amount, DEAL_TYPES, Signals, StageBadge, StatusBadge } from './bits';
import { CurrencySelect } from './create';
import {
  ChangePipelineDialog,
  LoseDialog,
  ReopenDialog,
  TransferDialog,
  WinDialog,
} from './dialogs';
import { FieldHelp } from '@/components/help/help';
import { ComposeButton } from '@/components/communication/composer';
import { RecordSequences } from '@/components/automations/enrollments';
import { Comments } from '@/components/customers/comments';
import { DocumentsTab } from '@/components/customers/documents';
import { RecordWhatsApp, useCanWhatsApp } from '@/components/communication/whatsapp';
import { track } from '@/lib/usage';

export function OpportunityDetail({ id }: { id: string }) {
  const t = useTranslations();
  const { can } = useSession();
  const opportunity = useOpportunity(id);
  if (opportunity.error && !opportunity.data) {
    // La API no distingue "no existe" de "no tienes acceso": tampoco la pantalla.
    if (opportunity.error instanceof ApiError && opportunity.error.status === 404)
      return (
        <EmptyState
          icon={SearchX}
          title={t('opportunities.notFound')}
          description={t('opportunities.notFoundBody')}
          actions={
            <>
              <Link href="/opportunities" className={buttonClass()}>
                {t('opportunities.backToList')}
              </Link>
              {can('opportunities.delete') ? (
                <Link href="/settings/trash" className={buttonClass()}>
                  {t('settings.trash')}
                </Link>
              ) : null}
            </>
          }
        />
      );
    return <LoadError error={opportunity.error} retry={opportunity.refetch} />;
  }
  if (!opportunity.data)
    return (
      <div aria-busy className="flex flex-col gap-4">
        <Skeleton className="h-7 w-1/3" />
        <Skeleton className="w-1/2" />
        <Skeleton className="h-64" />
      </div>
    );
  return <Detail opportunity={opportunity.data} />;
}

type Dialogs = 'win' | 'lose' | 'reopen' | 'pipeline' | 'transfer' | null;

function Detail({ opportunity: o }: { opportunity: OpportunityDto }) {
  const t = useTranslations('opportunities');
  const params = useSearchParams();
  const { can } = useSession();
  const [dialog, setDialog] = useState<Dialogs>(null);
  useEffect(() => track('record_viewed'), [o.id]);
  useEffect(() => {
    knownNames.set(o.id, o.name);
    knownNames.set(o.owner.id, o.owner.name);
  }, [o]);

  // Una cerrada admite notas y actividades de quien puede editar.
  const record: RecordTarget = {
    type: 'opportunity',
    id: o.id,
    name: o.name,
    canEdit: o.can.edit,
  };
  const whatsapp = useCanWhatsApp();
  const tabs: TabItem[] = [
    {
      value: 'activity',
      label: t('tabs.activity'),
      content: (
        <Timeline
          record={record}
          composer={
            <Composer
              record={record}
              links={{
                customers: o.party.restricted ? [] : [{ id: o.party.id, name: o.party.name }],
                leads: [],
                opportunities: [{ id: o.id, name: o.name }],
              }}
            />
          }
        />
      ),
    },
    { value: 'contacts', label: t('tabs.contacts'), content: <Contacts opportunity={o} /> },
    ...(can('proposals.view')
      ? [
          {
            value: 'proposals',
            label: t('tabs.proposals'),
            content: (
              <RecordProposals
                opportunity={{
                  id: o.id,
                  name: o.name,
                  currency: o.currency,
                  open: o.status === 'open',
                }}
              />
            ),
          },
        ]
      : []),
    { value: 'stages', label: t('tabs.stages'), content: <StageHistory opportunity={o} /> },
    ...(whatsapp.view
      ? [
          {
            value: 'whatsapp',
            label: t('tabs.whatsapp'),
            content: <RecordWhatsApp record={{ opportunityId: o.id }} />,
          },
        ]
      : []),
    { value: 'files', label: t('tabs.files'), content: <DocumentsTab record={record} /> },
    {
      value: 'comments',
      label: t('tabs.comments'),
      content: <Comments target="opportunity" id={o.id} />,
    },
    ...(can('audit.view')
      ? [
          {
            value: 'history',
            label: t('tabs.history'),
            content: <History path={`opportunities/${o.id}`} queryKey={['opportunity', o.id]} />,
          },
        ]
      : []),
    {
      value: 'data',
      label: t('tabs.data'),
      compactOnly: true,
      content: (
        <div className="lg:hidden">
          <Attributes opportunity={o} />
        </div>
      ),
    },
  ];
  const requested = params.get('tab');
  const tab = tabs.find((x) => x.value === requested)?.value ?? 'activity';

  return (
    <>
      <Header opportunity={o} onDialog={setDialog} />
      <StageBar opportunity={o} onDialog={setDialog} />
      <Notices opportunity={o} onDialog={setDialog} />
      {o.status === 'won' ? <OpportunityHandoffs opportunityId={o.id} /> : null}
      {o.status === 'open' ? (
        <NextActions
          entity="opportunity"
          id={o.id}
          version={`${o.version}:${o.lastInteractionAt}:${o.nextActivityAt}:${o.stageId}`}
          canEdit={o.can.edit}
        />
      ) : null}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Tabs
          label={t('recordTabs')}
          value={tab}
          onChange={(value) =>
            window.history.replaceState(
              null,
              '',
              value === 'activity'
                ? opportunityHref(o.id)
                : `${opportunityHref(o.id)}?tab=${value}`,
            )
          }
          items={tabs}
        />
        <aside
          aria-label={t('attributes')}
          className="border-line-strong rounded-md border px-4 py-1 max-lg:hidden"
        >
          <Attributes opportunity={o} />
          <div className="border-line border-t py-3">
            <RecordSequences entity="opportunity" recordId={o.id} canEdit={o.can.edit} />
          </div>
        </aside>
      </div>
      {dialog === 'win' ? <WinDialog opportunity={o} onClose={() => setDialog(null)} /> : null}
      {dialog === 'lose' ? <LoseDialog opportunity={o} onClose={() => setDialog(null)} /> : null}
      {dialog === 'reopen' ? (
        <ReopenDialog opportunity={o} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === 'pipeline' ? (
        <ChangePipelineDialog opportunity={o} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === 'transfer' ? (
        <TransferDialog opportunity={o} onClose={() => setDialog(null)} />
      ) : null}
    </>
  );
}

function Header({
  opportunity: o,
  onDialog,
}: {
  opportunity: OpportunityDto;
  onDialog: (d: Dialogs) => void;
}) {
  const t = useTranslations();
  const router = useRouter();
  const client = useQueryClient();
  const { can: allowed } = useSession();
  const { showError } = useErrors();
  const open = o.status === 'open';
  const restore = useMutation({
    mutationFn: () => api(`opportunities/${o.id}/restore`, { method: 'POST' }),
    onError: showError,
    onSettled: () => refreshOpportunities(client, o.id),
  });
  const remove = useMutation({
    mutationFn: () => api(`opportunities/${o.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast({
        title: t('opportunities.deleted', { name: o.name }),
        action: { label: t('common.undo'), onClick: () => restore.mutate() },
      });
      router.push('/opportunities');
      void client.invalidateQueries({ queryKey: ['opportunities'] });
      void client.invalidateQueries({ queryKey: ['trash'] });
    },
    onError: showError,
  });
  const duplicate = useMutation({
    mutationFn: () => api<OpportunityDto>(`opportunities/${o.id}/duplicate`, { method: 'POST' }),
    onSuccess: (copy) => {
      toast({ title: t('opportunities.duplicated', { name: copy.name }) });
      void refreshOpportunities(client);
      router.push(opportunityHref(copy.id));
    },
    onError: showError,
  });
  const { can } = o;
  const canDuplicate = allowed('opportunities.create');
  return (
    <header className="mb-4">
      <Link
        href="/opportunities"
        className="text-ink-2 hover:text-ink mb-2 inline-flex items-center gap-1 text-sm"
      >
        <ArrowLeft size={14} aria-hidden />
        {t('opportunities.backToList')}
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold">
            <span className="truncate">{o.name}</span>
            {open ? <StageBadge stageId={o.stageId} /> : <StatusBadge status={o.status} />}
            <Signals row={o} />
          </h1>
          <p className="text-ink-2 mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <CustomerLink customer={o.party} icon />
            <Amount row={o} />
            <Member member={o.owner} />
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ComposeButton
            origin={{
              opportunityId: o.id,
              ...(o.primaryContact ? { personId: o.primaryContact.id } : {}),
            }}
          />
          {open && can.edit ? (
            <>
              <Button variant="primary" icon={Trophy} onClick={() => onDialog('win')}>
                {t('opportunities.win')}
              </Button>
              <Button icon={ThumbsDown} onClick={() => onDialog('lose')}>
                {t('opportunities.lose')}
              </Button>
            </>
          ) : null}
          {!open && can.reopen ? (
            <Button icon={RotateCcw} onClick={() => onDialog('reopen')}>
              {t('opportunities.reopen')}
            </Button>
          ) : null}
          <Menu trigger={<IconButton icon={Ellipsis} label={t('ui.more')} />}>
            {open && can.edit ? (
              <MenuItem icon={Workflow} onSelect={() => onDialog('pipeline')}>
                {t('opportunities.changePipeline')}
              </MenuItem>
            ) : null}
            {can.assign ? (
              <MenuItem icon={UserRoundPen} onSelect={() => onDialog('transfer')}>
                {t('opportunities.transfer')}
              </MenuItem>
            ) : null}
            {canDuplicate ? (
              <MenuItem icon={Copy} onSelect={() => duplicate.mutate()}>
                {t('opportunities.duplicate')}
              </MenuItem>
            ) : null}
            {can.delete ? (
              <>
                <MenuSeparator />
                <MenuItem icon={Trash2} danger onSelect={() => remove.mutate()}>
                  {t('opportunities.delete')}
                </MenuItem>
              </>
            ) : null}
          </Menu>
        </div>
      </div>
    </header>
  );
}

/** Etapas abiertas en orden; Ganada y Perdida se alcanzan con su acción. */
function StageBar({
  opportunity: o,
  onDialog,
}: {
  opportunity: OpportunityDto;
  onDialog: (d: Dialogs) => void;
}) {
  const t = useTranslations('opportunities');
  const label = useLabel();
  const pipeline = usePipelines().find((p) => p.id === o.pipelineId);
  const move = useOpportunityAction<{ stageId: string; version: number }>(
    (id) => `opportunities/${id}/stage`,
  );
  const steps = openStages(pipeline, o.stageId);
  const index = o.status === 'open' ? steps.findIndex((s) => s.id === o.stageId) : steps.length;
  const editable = o.can.edit && o.status === 'open';
  const closing = pipeline?.stages.filter((s) => s.category !== 'open') ?? [];
  return (
    <nav aria-label={t('stageBar')} className="mb-4 overflow-x-auto">
      <ol className="flex min-w-max gap-1">
        {steps.map((s, i) => {
          const done = i < index;
          const here = s.id === o.stageId && o.status === 'open';
          return (
            <li key={s.id} className="flex-1">
              <button
                type="button"
                disabled={!editable || here || move.isPending}
                aria-current={here ? 'step' : undefined}
                onClick={() => move.mutate({ id: o.id, stageId: s.id, version: o.version })}
                className={cn(
                  'flex h-8 w-full min-w-28 items-center justify-center gap-1 rounded-sm px-3 text-sm',
                  here
                    ? 'bg-accent text-on-accent font-medium'
                    : done
                      ? 'bg-accent-subtle text-accent-ink'
                      : 'bg-muted text-ink-2',
                  editable && !here && 'hover:bg-selected',
                )}
              >
                {done ? <Check size={14} aria-hidden /> : null}
                <span className="truncate">{label(s.name)}</span>
              </button>
            </li>
          );
        })}
        {closing.map((s) => {
          const here = s.id === o.stageId;
          const won = s.category === 'won';
          return (
            <li key={s.id} className="flex-1">
              <button
                type="button"
                disabled={!editable}
                aria-current={here ? 'step' : undefined}
                onClick={() => onDialog(won ? 'win' : 'lose')}
                className={cn(
                  'flex h-8 w-full min-w-28 items-center justify-center gap-1 rounded-sm px-3 text-sm',
                  here
                    ? won
                      ? 'bg-ok-subtle text-ok font-medium'
                      : 'bg-danger-subtle text-danger font-medium'
                    : 'bg-muted text-ink-2',
                  editable && 'hover:bg-selected',
                )}
              >
                {won ? <Trophy size={14} aria-hidden /> : <ThumbsDown size={14} aria-hidden />}
                <span className="truncate">{label(s.name)}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Ganada, perdida, aviso de contacto y oportunidad estancada. */
function Notices({
  opportunity: o,
  onDialog,
}: {
  opportunity: OpportunityDto;
  onDialog: (d: Dialogs) => void;
}) {
  const t = useTranslations('opportunities');
  const label = useLabel();
  const format = useFormat();
  const { me } = useSession();
  const { data: lookups } = useLookups();
  const notices: ReactNode[] = [];
  const reopen =
    o.can.reopen && o.status !== 'open' ? (
      <Button size="sm" icon={RotateCcw} onClick={() => onDialog('reopen')}>
        {t('reopen')}
      </Button>
    ) : undefined;
  if (o.status === 'won')
    notices.push(
      <Banner key="won" tone="ok" action={reopen}>
        <p>
          {t('wonBanner', {
            date: o.closedAt ? format.date(o.closedAt) : '',
            name: o.closedBy?.name ?? '',
          })}
        </p>
        {o.fxRate && o.amountBase.value ? (
          <p className="text-ink-2">
            {t('frozenRate', {
              rate: format.number(Number(o.fxRate)),
              value: format.money(o.amountBase.value, me.organization.baseCurrency),
            })}
          </p>
        ) : null}
      </Banner>,
    );
  if (o.status === 'lost') {
    const reason = lookups?.lists.lost_reason?.find((v) => v.id === o.lostReasonId);
    notices.push(
      <Banner key="lost" tone="warn" action={reopen}>
        <p>
          {t('lostBanner', {
            date: o.closedAt ? format.date(o.closedAt) : '',
            reason: reason ? label(reason.label) : '',
          })}
        </p>
        {o.closeComment ? <p className="text-ink-2">{o.closeComment}</p> : null}
      </Banner>,
    );
  }
  if (o.status === 'open' && o.isStalled)
    notices.push(
      <Banner key="stalled" tone="warn">
        {t('stalledBanner', { date: format.date(o.stageEnteredAt) })}
      </Banner>,
    );
  if (o.status === 'open' && o.risk.atRisk) notices.push(<RiskBanner key="risk" risk={o.risk} />);
  if (o.contactWarning)
    notices.push(
      <Banner key="contact" tone="info">
        {t('contactWarning')}
      </Banner>,
    );
  // Oportunidad de renovación (F09): ganarla renueva el servicio; perderla lo deja sin renovar.
  if (o.renewal)
    notices.push(
      <Banner key="renewal" tone="info">
        {t('renewalOf', { date: format.day(o.renewal.dueDate) })}{' '}
        <Link href={serviceHref(o.renewal.serviceId)} className="font-medium hover:underline">
          {o.renewal.serviceName}
        </Link>
      </Banner>,
    );
  if (notices.length === 0) return null;
  return <div className="mb-4 flex flex-col gap-2">{notices}</div>;
}

/** Personas con rol en la oportunidad; una es la principal. */
function Contacts({ opportunity: o }: { opportunity: OpportunityDto }) {
  const t = useTranslations('opportunities');
  const label = useLabel();
  const client = useQueryClient();
  const { showError } = useErrors();
  const { data: lookups } = useLookups();
  const [personId, setPersonId] = useState<string | null>(null);
  const [roleId, setRoleId] = useState<string | null>(null);
  const after = (updated: OpportunityDto) => {
    client.setQueryData(['opportunity', o.id], updated);
    void refreshOpportunities(client, o.id);
  };
  const add = useMutation({
    mutationFn: () =>
      api<OpportunityDto>(`opportunities/${o.id}/contacts`, {
        method: 'POST',
        body: { personId, roleId },
      }),
    onSuccess: (updated) => {
      setPersonId(null);
      setRoleId(null);
      after(updated);
    },
    onError: showError,
  });
  const setRole = useMutation({
    mutationFn: ({ id, roleId }: { id: string; roleId: string | null }) =>
      api<OpportunityDto>(`opportunities/${o.id}/contacts/${id}`, {
        method: 'PATCH',
        body: { roleId },
      }),
    onSuccess: after,
    onError: showError,
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      api<OpportunityDto>(`opportunities/${o.id}/contacts/${id}`, { method: 'DELETE' }),
    onSuccess: after,
    onError: showError,
  });
  const primary = useOpportunityAction<{ primaryContactId: string; version: number }>(
    (id) => `opportunities/${id}`,
    'PATCH',
  );
  const role = (id: string | null) => {
    const found = lookups?.lists.opportunity_contact_role?.find((v) => v.id === id);
    return found ? label(found.label) : null;
  };
  const editable = o.can.edit;
  return (
    <div className="flex flex-col gap-4">
      {o.contacts.length === 0 ? (
        <EmptyState icon={Users} title={t('noContacts')} description={t('noContactsBody')} />
      ) : (
        <ul className="divide-line flex flex-col divide-y">
          {o.contacts.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="flex items-center gap-2 font-medium">
                  <CustomerLink customer={c.person} />
                  {c.isPrimary ? (
                    <span className="text-accent-ink inline-flex items-center gap-1 text-xs">
                      <Star size={12} aria-hidden />
                      {t('primaryContact')}
                    </span>
                  ) : null}
                </p>
                <p className="text-ink-2 flex flex-wrap gap-x-3 text-sm">
                  {c.jobTitle ? <span>{c.jobTitle}</span> : null}
                  {c.email ? <ContactLink type="email" value={c.email} /> : null}
                  {c.phone ? <ContactLink type="phone" value={c.phone} /> : null}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {editable ? (
                  <span className="w-44">
                    <ListSelect
                      list="opportunity_contact_role"
                      aria-label={t('contactRole', { name: c.person.name })}
                      value={c.roleId}
                      onChange={(roleId) => setRole.mutate({ id: c.id, roleId })}
                    />
                  </span>
                ) : (
                  <span className="text-ink-2 text-sm">{role(c.roleId)}</span>
                )}
                {editable && !c.isPrimary ? (
                  <IconButton
                    icon={Star}
                    size="sm"
                    label={t('makePrimary', { name: c.person.name })}
                    onClick={() =>
                      primary.mutate({
                        id: o.id,
                        primaryContactId: c.person.id,
                        version: o.version,
                      })
                    }
                  />
                ) : null}
                {editable ? (
                  <IconButton
                    icon={X}
                    size="sm"
                    label={t('removeContact', { name: c.person.name })}
                    onClick={() => remove.mutate(c.id)}
                  />
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {editable ? (
        <div className="flex flex-wrap items-end gap-2">
          <Field label={t('addContact')} className="min-w-56 flex-1">
            <CustomerSelect
              kind="person"
              creatable
              exclude={o.contacts.map((c) => c.person.id)}
              value={personId}
              onChange={setPersonId}
            />
          </Field>
          <Field label={t('fields.contactRole')} className="w-48">
            <ListSelect list="opportunity_contact_role" value={roleId} onChange={setRoleId} />
          </Field>
          <Button disabled={!personId} loading={add.isPending} onClick={() => add.mutate()}>
            {t('add')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** Recorrido por etapas, con el tiempo en cada una. */
function StageHistory({ opportunity: o }: { opportunity: OpportunityDto }) {
  const t = useTranslations('opportunities');
  const label = useLabel();
  const format = useFormat();
  const stageOf = useStageOf();
  const history = useQuery({
    queryKey: ['opportunity', o.id, 'stages', o.version],
    queryFn: () => api<{ items: StageHistoryEntry[] }>(`opportunities/${o.id}/stages`),
    select: (d) => d.items,
  });
  if (history.error) return <LoadError error={history.error} retry={history.refetch} />;
  if (history.isPending) return <Skeleton className="h-24" />;
  const name = (id: string | null) => {
    const stage = stageOf(id);
    return stage ? label(stage.name) : t('archivedStage');
  };
  const duration = (seconds: number) => {
    const days = Math.floor(seconds / 86_400);
    const hours = Math.floor((seconds % 86_400) / 3600);
    return days > 0 ? t('durationDays', { days, hours }) : t('durationHours', { hours });
  };
  return (
    <ol className="flex flex-col gap-3">
      {history.data.map((h) => (
        <li key={h.id} className="flex flex-wrap items-baseline gap-x-3 text-sm">
          <span className="font-medium">
            {h.fromStageId
              ? t('stageMove', { from: name(h.fromStageId), to: name(h.toStageId) })
              : t('stageStart', { to: name(h.toStageId) })}
          </span>
          <span className="text-ink-2">{format.dateTime(h.changedAt)}</span>
          {h.changedBy ? <Member member={h.changedBy} /> : null}
          {h.secondsInPreviousStage !== null && h.fromStageId ? (
            <span className="text-ink-3">
              {t('timeIn', {
                stage: name(h.fromStageId),
                time: duration(h.secondsInPreviousStage),
              })}
            </span>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

/** Datos editables en línea mientras está abierta. */
function Attributes({ opportunity: o }: { opportunity: OpportunityDto }) {
  const t = useTranslations('opportunities');
  const label = useLabel();
  const format = useFormat();
  const client = useQueryClient();
  const { data: lookups } = useLookups();
  const update = useOpportunityAction<Record<string, unknown> & { version: number }>(
    (id) => `opportunities/${id}`,
    'PATCH',
  );
  const save = (patch: Record<string, unknown>) =>
    update
      .mutateAsync({ id: o.id, version: o.version, ...patch })
      .then(() => refreshCustomers(client, o.party.id));
  const editable = o.can.edit && o.status === 'open';
  const customFields = useCustomFields('opportunity');
  // Disposición del tipo de negocio, si tiene una propia.
  const layout = useFormLayout('opportunity', o.dealType);
  const source = lookups?.lists.lead_source?.find((v) => v.id === o.sourceId);
  const stage = useStageOf()(o.stageId);
  const fields: Record<string, ReactNode> = {
    name: (
      <InlineEdit
        label={t('fields.name')}
        editable={editable}
        editor={(close) => (
          <TextEditor
            initial={o.name}
            onCancel={close}
            onSave={(v) => (v ? save({ name: v }).then(close) : Promise.resolve(close()))}
          />
        )}
      >
        {o.name}
      </InlineEdit>
    ),
    amount: (
      <InlineEdit
        label={t('fields.amount')}
        editable={editable}
        editor={(close) => (
          <AmountEditor opportunity={o} onCancel={close} onSave={(p) => save(p).then(close)} />
        )}
      >
        {o.amount === null ? null : <Amount row={o} />}
      </InlineEdit>
    ),
    probability: (
      <InlineEdit
        label={t('fields.probability')}
        help={<FieldHelp field="probability" />}
        editable={editable && o.can.editProbability}
        editor={(close) => (
          <ProbabilityEditor
            initial={o.probabilityOverride}
            stage={stage?.probability ?? 0}
            onCancel={close}
            onSave={(probabilityOverride) => save({ probabilityOverride }).then(close)}
          />
        )}
      >
        <span>
          {format.percent(o.probability)}
          {o.probabilityOverride === null ? null : (
            <span className="text-ink-3 ml-1 text-xs">{t('probabilityOverridden')}</span>
          )}
        </span>
      </InlineEdit>
    ),
    expectedCloseDate: (
      <InlineEdit
        label={t('fields.expectedCloseDate')}
        editable={editable}
        editor={(close) => (
          <Input
            autoFocus
            type="date"
            defaultValue={o.expectedCloseDate ?? ''}
            onKeyDown={(e) => e.key === 'Escape' && close()}
            onBlur={(e) => {
              const value = e.target.value || null;
              if (value === o.expectedCloseDate) close();
              else void save({ expectedCloseDate: value }).then(close);
            }}
          />
        )}
      >
        {o.expectedCloseDate ? format.day(o.expectedCloseDate) : null}
      </InlineEdit>
    ),
    closedAt: o.closedAt ? (
      <InlineEdit label={t('columns.closedAt')} editable={false} editor={() => null}>
        {format.date(o.closedAt)}
      </InlineEdit>
    ) : null,
    dealType: (
      <InlineEdit
        label={t('fields.dealType')}
        editable={editable}
        editor={(close) => (
          <Select
            autoFocus
            value={o.dealType}
            onChange={(e) => void save({ dealType: e.target.value }).then(close)}
          >
            {DEAL_TYPES.map((d) => (
              <option key={d} value={d}>
                {t(`dealTypes.${d}`)}
              </option>
            ))}
          </Select>
        )}
      >
        {t(`dealTypes.${o.dealType}`)}
      </InlineEdit>
    ),
    primaryContact: (
      <InlineEdit label={t('fields.primaryContact')} editable={false} editor={() => null}>
        {o.primaryContact ? <CustomerLink customer={o.primaryContact} /> : null}
      </InlineEdit>
    ),
    sourceId: (
      <InlineEdit
        label={t('columns.sourceId')}
        editable={editable}
        editor={(close) => (
          <ListSelect
            autoFocus
            list="lead_source"
            value={o.sourceId}
            onChange={(sourceId) => void save({ sourceId }).then(close)}
          />
        )}
      >
        {source ? label(source.label) : null}
      </InlineEdit>
    ),
    tags: (
      <InlineEdit
        label={t('columns.tags')}
        editable={editable}
        editor={(close) => (
          <TagsEditor
            initial={o.tagIds}
            onCancel={close}
            onSave={(tagIds) => save({ tagIds }).then(close)}
          />
        )}
      >
        {o.tagIds.length > 0 ? <Tags ids={o.tagIds} /> : null}
      </InlineEdit>
    ),
    team: (
      <InlineEdit label={t('columns.team')} editable={false} editor={() => null}>
        {o.team?.name}
      </InlineEdit>
    ),
    sourceLead: o.sourceLead ? (
      <InlineEdit label={t('fields.sourceLead')} editable={false} editor={() => null}>
        {o.sourceLead.restricted ? (
          o.sourceLead.name
        ) : (
          <Link href={`/leads/${o.sourceLead.id}`} className="text-accent-ink hover:underline">
            {o.sourceLead.name}
          </Link>
        )}
      </InlineEdit>
    ) : null,
    createdAt: (
      <InlineEdit label={t('columns.createdAt')} editable={false} editor={() => null}>
        <span>
          {format.date(o.createdAt)}
          {o.createdBy ? <span className="text-ink-2">{` · ${o.createdBy.name}`}</span> : null}
        </span>
      </InlineEdit>
    ),
  };
  for (const f of customFields) {
    fields[customRef(f.key)] = (
      <CustomInlineField
        field={f}
        value={o.customFields[f.key]}
        refs={o.customRefs}
        editable={editable}
        onSave={(v) => save({ customFields: { [f.key]: v } })}
      />
    );
  }
  return (
    <div className="flex flex-col">
      <LayoutSections
        layout={layout.data}
        fallback={defaultSections('opportunity', customFields)}
        fields={fields}
        section={(s, children) => <PlainSection title={s.title}>{children}</PlainSection>}
      />
    </div>
  );
}

function EditorButtons({ saving, onCancel }: { saving: boolean; onCancel: () => void }) {
  const t = useTranslations('ui');
  return (
    <div className="flex justify-end gap-2">
      <Button size="sm" onClick={onCancel}>
        {t('cancel')}
      </Button>
      <Button size="sm" type="submit" variant="primary" loading={saving}>
        {t('save')}
      </Button>
    </div>
  );
}

function useSaving(onSave: () => Promise<unknown>) {
  const [saving, setSaving] = useState(false);
  return {
    saving,
    submit: (e: React.FormEvent) => {
      e.preventDefault();
      setSaving(true);
      onSave().catch(() => setSaving(false));
    },
  };
}

function TextEditor({
  initial,
  onSave,
  onCancel,
}: {
  initial: string;
  onSave: (value: string) => Promise<unknown>;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const { saving, submit } = useSaving(() => onSave(value.trim()));
  return (
    <form
      className="flex flex-col gap-2 py-1"
      onSubmit={submit}
      onKeyDown={(e) => e.key === 'Escape' && onCancel()}
    >
      <Input autoFocus maxLength={300} value={value} onChange={(e) => setValue(e.target.value)} />
      <EditorButtons saving={saving} onCancel={onCancel} />
    </form>
  );
}

function AmountEditor({
  opportunity: o,
  onSave,
  onCancel,
}: {
  opportunity: OpportunityDto;
  onSave: (patch: Record<string, unknown>) => Promise<unknown>;
  onCancel: () => void;
}) {
  const t = useTranslations('opportunities');
  const { me } = useSession();
  const [amount, setAmount] = useState(o.amount ?? '');
  const [currency, setCurrency] = useState(o.currency ?? me.organization.baseCurrency ?? '');
  const { saving, submit } = useSaving(() =>
    onSave(
      amount.trim()
        ? { amount: amount.trim().replace(',', '.'), currency }
        : { amount: null, currency: null },
    ),
  );
  return (
    <form
      className="flex flex-col gap-2 py-1"
      onSubmit={submit}
      onKeyDown={(e) => e.key === 'Escape' && onCancel()}
    >
      <span className="flex gap-2">
        <Input
          autoFocus
          inputMode="decimal"
          aria-label={t('fields.amount')}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
        <span className="w-24 shrink-0">
          <CurrencySelect
            aria-label={t('fields.currency')}
            value={currency}
            onChange={setCurrency}
          />
        </span>
      </span>
      <EditorButtons saving={saving} onCancel={onCancel} />
    </form>
  );
}

/** Vacío vuelve a la probabilidad de la etapa. */
function ProbabilityEditor({
  initial,
  stage,
  onSave,
  onCancel,
}: {
  initial: number | null;
  stage: number;
  onSave: (value: number | null) => Promise<unknown>;
  onCancel: () => void;
}) {
  const t = useTranslations('opportunities');
  const [value, setValue] = useState(initial === null ? '' : String(initial));
  const { saving, submit } = useSaving(() =>
    onSave(value.trim() === '' ? null : Math.min(100, Math.max(0, Math.round(Number(value))))),
  );
  return (
    <form
      className="flex flex-col gap-2 py-1"
      onSubmit={submit}
      onKeyDown={(e) => e.key === 'Escape' && onCancel()}
    >
      <Input
        autoFocus
        type="number"
        min={0}
        max={100}
        placeholder={String(stage)}
        aria-describedby="probability-hint"
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      <p id="probability-hint" className="text-ink-2 text-xs">
        {t('probabilityHint', { value: stage })}
      </p>
      <EditorButtons saving={saving} onCancel={onCancel} />
    </form>
  );
}

function TagsEditor({
  initial,
  onSave,
  onCancel,
}: {
  initial: string[];
  onSave: (value: string[]) => Promise<unknown>;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const { saving, submit } = useSaving(() => onSave(value));
  return (
    <form
      className="flex flex-col gap-2 py-1"
      onSubmit={submit}
      onKeyDown={(e) => e.key === 'Escape' && onCancel()}
    >
      <TagSelect value={value} onChange={setValue} />
      <EditorButtons saving={saving} onCancel={onCancel} />
    </form>
  );
}
