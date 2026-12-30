'use client';

import type { ContactPointInput, LeadDto, LeadDuplicate, LeadStatusDto } from '@crm/contracts';
import {
  Banner,
  Button,
  buttonClass,
  Dialog,
  EmptyState,
  Field,
  IconButton,
  InlineEdit,
  Input,
  Menu,
  MenuItem,
  MenuSeparator,
  Skeleton,
  Tabs,
  cn,
  toast,
  type TabItem,
} from '@crm/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRightLeft,
  Ban,
  Check,
  Ellipsis,
  RotateCcw,
  SearchX,
  Trash2,
  UserRoundPen,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';
import { OpportunityLink } from '@/components/activities/bits';
import { Composer } from '@/components/activities/composer';
import { ContactLink, CustomerLink, Member, When } from '@/components/customers/bits';
import { History } from '@/components/customers/history';
import {
  CountrySelect,
  ListSelect,
  MemberSelect,
  TeamSelect,
} from '@/components/customers/pickers';
import { Timeline } from '@/components/customers/timeline';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api, ApiError } from '@/lib/client-api';
import { knownNames, useLookups } from '@/lib/customers';
import { countryName } from '@/lib/intl';
import { leadHref, refreshLeads, useLead, useLeadAction, useLeadStatuses } from '@/lib/leads';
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
import { isActive, LeadStatusBadge, Uncontacted } from './bits';
import { LeadScore, NextActions } from '@/components/intelligence/bits';
import { Duplicates } from './create';
import { ConvertDialog, DisqualifyDialog, ReopenDialog } from './dialogs';
import { ComposeButton } from '@/components/communication/composer';
import { RecordSequences } from '@/components/automations/enrollments';
import { Comments } from '@/components/customers/comments';
import { DocumentsTab } from '@/components/customers/documents';
import { RecordWhatsApp, useCanWhatsApp } from '@/components/communication/whatsapp';
import { track } from '@/lib/usage';

export function LeadDetail({ id }: { id: string }) {
  const t = useTranslations();
  const { can } = useSession();
  const lead = useLead(id);
  if (lead.error && !lead.data) {
    // La API no distingue "no existe" de "no tienes acceso": tampoco la pantalla.
    if (lead.error instanceof ApiError && lead.error.status === 404)
      return (
        <EmptyState
          icon={SearchX}
          title={t('leads.notFound')}
          description={t('leads.notFoundBody')}
          actions={
            <>
              <Link href="/leads" className={buttonClass()}>
                {t('leads.backToList')}
              </Link>
              {can('leads.delete') ? (
                <Link href="/settings/trash" className={buttonClass()}>
                  {t('settings.trash')}
                </Link>
              ) : null}
            </>
          }
        />
      );
    return <LoadError error={lead.error} retry={lead.refetch} />;
  }
  if (!lead.data)
    return (
      <div aria-busy className="flex flex-col gap-4">
        <Skeleton className="h-7 w-1/3" />
        <Skeleton className="w-1/2" />
        <Skeleton className="h-64" />
      </div>
    );
  return <Detail lead={lead.data} />;
}

type Dialogs = 'convert' | 'disqualify' | 'reopen' | 'transfer' | null;

function Detail({ lead }: { lead: LeadDto }) {
  const t = useTranslations('leads');
  const params = useSearchParams();
  const { can } = useSession();
  const statuses = useLeadStatuses();
  const status = statuses.find((s) => s.id === lead.statusId);
  const [dialog, setDialog] = useState<Dialogs>(null);
  useEffect(() => track('record_viewed'), [lead.id]);
  useEffect(() => {
    knownNames.set(lead.id, lead.name);
    knownNames.set(lead.owner.id, lead.owner.name);
  }, [lead]);

  // Un convertido queda de sólo lectura, pero admite notas.
  const record: RecordTarget = {
    type: 'lead',
    id: lead.id,
    name: lead.name,
    canEdit: lead.can.edit || (status?.category === 'converted' && can('leads.edit')),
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
                customers: [],
                leads: [{ id: lead.id, name: lead.name }],
                opportunities: [],
              }}
            />
          }
        />
      ),
    },
    {
      value: 'comments',
      label: t('tabs.comments'),
      content: <Comments target="lead" id={lead.id} />,
    },
    ...(whatsapp.view
      ? [
          {
            value: 'whatsapp',
            label: t('tabs.whatsapp'),
            content: (
              <RecordWhatsApp record={{ leadId: lead.id }} contactPoints={lead.contactPoints} />
            ),
          },
        ]
      : []),
    { value: 'files', label: t('tabs.files'), content: <DocumentsTab record={record} /> },
    { value: 'origin', label: t('tabs.origin'), content: <Origin lead={lead} /> },
    { value: 'duplicates', label: t('tabs.duplicates'), content: <LeadDuplicates lead={lead} /> },
    ...(can('audit.view')
      ? [
          {
            value: 'history',
            label: t('tabs.history'),
            content: <History path={`leads/${lead.id}`} queryKey={['lead', lead.id]} />,
          },
        ]
      : []),
    {
      value: 'data',
      label: t('tabs.data'),
      compactOnly: true,
      content: (
        <div className="space-y-4 lg:hidden">
          <Attributes lead={lead} />
          <LeadScore lead={lead} />
        </div>
      ),
    },
  ];
  const requested = params.get('tab');
  const tab = tabs.find((x) => x.value === requested)?.value ?? 'activity';

  return (
    <>
      <Header lead={lead} status={status} onDialog={setDialog} />
      <StatusBar lead={lead} statuses={statuses} />
      <Notices lead={lead} status={status} statuses={statuses} onDialog={setDialog} />
      {isActive(status) ? (
        <NextActions
          entity="lead"
          id={lead.id}
          version={`${lead.version}:${lead.lastInteractionAt}:${lead.nextActivityAt}`}
          canEdit={lead.can.edit}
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
              value === 'activity' ? leadHref(lead.id) : `${leadHref(lead.id)}?tab=${value}`,
            )
          }
          items={tabs}
        />
        <aside
          aria-label={t('attributes')}
          className="border-line-strong rounded-md border px-4 py-1 max-lg:hidden"
        >
          <Attributes lead={lead} />
          {lead.score !== null ? (
            <div className="border-line border-t py-3">
              <LeadScore lead={lead} />
            </div>
          ) : null}
          <div className="border-line border-t py-3">
            <RecordSequences entity="lead" recordId={lead.id} canEdit={lead.can.edit} />
          </div>
        </aside>
      </div>
      {dialog === 'convert' ? <ConvertDialog lead={lead} onClose={() => setDialog(null)} /> : null}
      {dialog === 'disqualify' ? (
        <DisqualifyDialog
          leads={[{ id: lead.id, version: lead.version }]}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === 'reopen' ? <ReopenDialog lead={lead} onClose={() => setDialog(null)} /> : null}
      {dialog === 'transfer' ? (
        <TransferDialog lead={lead} onClose={() => setDialog(null)} />
      ) : null}
    </>
  );
}

function Header({
  lead,
  status,
  onDialog,
}: {
  lead: LeadDto;
  status: LeadStatusDto | undefined;
  onDialog: (d: Dialogs) => void;
}) {
  const t = useTranslations();
  const router = useRouter();
  const client = useQueryClient();
  const { showError } = useErrors();
  const active = isActive(status);
  const restore = useMutation({
    mutationFn: () => api(`leads/${lead.id}/restore`, { method: 'POST' }),
    onError: showError,
    onSettled: () => refreshLeads(client, lead.id),
  });
  const remove = useMutation({
    mutationFn: () => api(`leads/${lead.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast({
        title: t('leads.deleted', { name: lead.name }),
        action: { label: t('common.undo'), onClick: () => restore.mutate() },
      });
      router.push('/leads');
      void client.invalidateQueries({ queryKey: ['leads'] });
      void client.invalidateQueries({ queryKey: ['trash'] });
    },
    onError: showError,
  });
  const { can } = lead;
  return (
    <header className="mb-4">
      <Link
        href="/leads"
        className="text-ink-2 hover:text-ink mb-2 inline-flex items-center gap-1 text-sm"
      >
        <ArrowLeft size={14} aria-hidden />
        {t('leads.backToList')}
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold">
            <span className="truncate">{lead.name}</span>
            <LeadStatusBadge statusId={lead.statusId} />
            <Uncontacted lead={lead} />
          </h1>
          <p className="text-ink-2 mt-1 flex flex-wrap items-center gap-x-3 text-sm">
            {lead.companyName && lead.companyName !== lead.name ? (
              <span>{lead.companyName}</span>
            ) : null}
            <Member member={lead.owner} />
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ComposeButton origin={{ leadId: lead.id }} />
          {active && can.convert ? (
            <Button variant="primary" icon={ArrowRightLeft} onClick={() => onDialog('convert')}>
              {t('leads.convert.open')}
            </Button>
          ) : null}
          {active && can.edit ? (
            <Button icon={Ban} onClick={() => onDialog('disqualify')}>
              {t('leads.disqualify')}
            </Button>
          ) : null}
          {status?.category === 'disqualified' && can.edit ? (
            <Button icon={RotateCcw} onClick={() => onDialog('reopen')}>
              {t('leads.reopen')}
            </Button>
          ) : null}
          {can.assign || can.delete ? (
            <Menu trigger={<IconButton icon={Ellipsis} label={t('ui.more')} />}>
              {can.assign ? (
                <MenuItem icon={UserRoundPen} onSelect={() => onDialog('transfer')}>
                  {t('leads.transfer')}
                </MenuItem>
              ) : null}
              {can.assign && can.delete ? <MenuSeparator /> : null}
              {can.delete ? (
                <MenuItem icon={Trash2} danger onSelect={() => remove.mutate()}>
                  {t('leads.delete')}
                </MenuItem>
              ) : null}
            </Menu>
          ) : null}
        </div>
      </div>
    </header>
  );
}

/** Estados abiertos y calificados en orden; los finales se alcanzan con su acción. */
function StatusBar({ lead, statuses }: { lead: LeadDto; statuses: LeadStatusDto[] }) {
  const t = useTranslations('leads');
  const label = useLabel();
  const move = useLeadAction<{ statusId: string; version: number }>((id) => `leads/${id}/status`);
  const steps = statuses.filter((s) => isActive(s) && (!s.isArchived || s.id === lead.statusId));
  const current = statuses.find((s) => s.id === lead.statusId);
  const index = steps.findIndex((s) => s.id === lead.statusId);
  const editable = lead.can.edit && isActive(current);
  return (
    <nav aria-label={t('statusBar')} className="mb-4 overflow-x-auto">
      <ol className="flex min-w-max gap-1">
        {steps.map((s, i) => {
          const done = index >= 0 && i < index;
          const here = s.id === lead.statusId;
          return (
            <li key={s.id} className="flex-1">
              <button
                type="button"
                disabled={!editable || here || move.isPending}
                aria-current={here ? 'step' : undefined}
                onClick={() => move.mutate({ id: lead.id, statusId: s.id, version: lead.version })}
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
      </ol>
    </nav>
  );
}

/** Convertido, descartado y la sugerencia de F01 tras el primer contacto. */
function Notices({
  lead,
  status,
  statuses,
  onDialog,
}: {
  lead: LeadDto;
  status: LeadStatusDto | undefined;
  statuses: LeadStatusDto[];
  onDialog: (d: Dialogs) => void;
}) {
  const t = useTranslations('leads');
  const label = useLabel();
  const format = useFormat();
  const { data: lookups } = useLookups();
  const move = useLeadAction<{ statusId: string; version: number }>((id) => `leads/${id}/status`);
  if (status?.category === 'converted')
    return (
      <div className="mb-4">
        <Banner tone="ok">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              {t('convertedBanner', {
                date: format.date(lead.convertedAt ?? lead.statusChangedAt),
                name: lead.convertedBy?.name ?? '',
              })}
            </span>
            {lead.convertedPerson ? <CustomerLink customer={lead.convertedPerson} icon /> : null}
            {lead.convertedCompany ? <CustomerLink customer={lead.convertedCompany} icon /> : null}
            {lead.convertedOpportunity ? (
              <OpportunityLink opportunity={lead.convertedOpportunity} />
            ) : null}
          </span>
        </Banner>
      </div>
    );
  if (status?.category === 'disqualified') {
    const reason = lookups?.lists.disqualify_reason?.find((v) => v.id === lead.disqualifyReasonId);
    return (
      <div className="mb-4">
        <Banner
          tone="warn"
          action={
            lead.can.edit ? (
              <Button size="sm" icon={RotateCcw} onClick={() => onDialog('reopen')}>
                {t('reopen')}
              </Button>
            ) : undefined
          }
        >
          <p>{t('disqualifiedBanner', { reason: reason ? label(reason.label) : '' })}</p>
          {lead.disqualifyComment ? <p className="text-ink-2">{lead.disqualifyComment}</p> : null}
        </Banner>
      </div>
    );
  }
  // F01: tras la primera interacción se propone pasar a "En contacto"; decide la persona.
  const open = statuses.filter((s) => s.category === 'open' && !s.isArchived);
  const target = open.at(-1);
  if (
    lead.firstContactedAt &&
    lead.can.edit &&
    status?.category === 'open' &&
    target &&
    target.id !== status.id &&
    open.findIndex((s) => s.id === status.id) < open.length - 1
  )
    return (
      <div className="mb-4">
        <Banner
          tone="info"
          action={
            <Button
              size="sm"
              loading={move.isPending}
              onClick={() =>
                move.mutate({ id: lead.id, statusId: target.id, version: lead.version })
              }
            >
              {t('moveToStatus', { status: label(target.name) })}
            </Button>
          }
        >
          {t('contactedSuggestion', { status: label(target.name) })}
        </Banner>
      </div>
    );
  return null;
}

function Origin({ lead }: { lead: LeadDto }) {
  const t = useTranslations('leads');
  const label = useLabel();
  const format = useFormat();
  const { data: lookups } = useLookups();
  const source = lookups?.lists.lead_source?.find((v) => v.id === lead.sourceId);
  const rows: [string, ReactNode][] = [
    [t('fields.sourceId'), source ? label(source.label) : null],
    [t('fields.sourceDetail'), lead.sourceDetail],
    [t('columns.createdAt'), format.dateTime(lead.createdAt)],
    [t('fields.createdBy'), lead.createdBy ? <Member member={lead.createdBy} /> : null],
    [
      t('fields.firstContactedAt'),
      lead.firstContactedAt ? format.dateTime(lead.firstContactedAt) : null,
    ],
    [t('fields.qualifiedAt'), lead.qualifiedAt ? format.dateTime(lead.qualifiedAt) : null],
    [
      t('columns.lastInteractionAt'),
      lead.lastInteractionAt ? <When iso={lead.lastInteractionAt} /> : null,
    ],
  ];
  return (
    <dl className="grid grid-cols-[minmax(0,180px)_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
      {rows.map(([name, value]) => (
        <div key={name} className="contents">
          <dt className="text-ink-2">{name}</dt>
          <dd className={cn(!value && 'text-ink-3')}>{value || t('none')}</dd>
        </div>
      ))}
    </dl>
  );
}

function LeadDuplicates({ lead }: { lead: LeadDto }) {
  const t = useTranslations('leads');
  const query = useQuery({
    queryKey: ['lead', lead.id, 'duplicates'],
    queryFn: () => api<{ items: LeadDuplicate[] }>(`leads/${lead.id}/duplicates`),
    select: (d) => d.items,
  });
  if (query.error) return <LoadError error={query.error} retry={query.refetch} />;
  if (query.isPending) return <Skeleton className="h-16" />;
  if (query.data.length === 0) return <EmptyState icon={SearchX} title={t('noDuplicates')} />;
  return <Duplicates items={query.data} />;
}

/** Datos del lead, editables en línea salvo que esté convertido. */
function Attributes({ lead }: { lead: LeadDto }) {
  const t = useTranslations('leads');
  const label = useLabel();
  const format = useFormat();
  const { data: lookups } = useLookups();
  const update = useLeadAction<Record<string, unknown> & { version: number }>(
    (id) => `leads/${id}`,
    'PATCH',
  );
  const save = (patch: Record<string, unknown>) =>
    update.mutateAsync({ id: lead.id, version: lead.version, ...patch });
  const editable = lead.can.edit;
  const customFields = useCustomFields('lead');
  const layout = useFormLayout('lead');
  const source = lookups?.lists.lead_source?.find((v) => v.id === lead.sourceId);
  const contact = (type: 'email' | 'phone') =>
    lead.contactPoints.find((c) => (type === 'email' ? c.type === 'email' : c.type !== 'email'));
  /** Reemplaza el principal de ese tipo y conserva los demás. */
  const saveContact = (type: 'email' | 'phone', value: string) => {
    const current = contact(type);
    const others: ContactPointInput[] = lead.contactPoints
      .filter((c) => c.id !== current?.id)
      .map((c) => ({
        id: c.id,
        type: c.type,
        label: c.label,
        value: c.value,
        isPrimary: c.isPrimary,
      }));
    const next: ContactPointInput[] = value.trim()
      ? [
          {
            ...(current ? { id: current.id } : {}),
            type: current?.type ?? type,
            label: 'work',
            value: value.trim(),
            isPrimary: true,
          },
        ]
      : [];
    return save({ contactPoints: [...others, ...next] });
  };
  const text = (
    field:
      'firstName' | 'lastName' | 'companyName' | 'jobTitle' | 'city' | 'website' | 'sourceDetail',
    max: number,
  ) => (
    <InlineEdit
      key={field}
      label={t(`fields.${field}`)}
      editable={editable}
      editor={(close) => (
        <TextEditor
          initial={lead[field] ?? ''}
          max={max}
          onCancel={close}
          onSave={(v) => save({ [field]: v || null }).then(close)}
        />
      )}
    >
      {lead[field]}
    </InlineEdit>
  );
  const contactField = (type: 'email' | 'phone') => {
    const c = contact(type);
    return (
      <InlineEdit
        label={t(`fields.${type}`)}
        editable={editable}
        editor={(close) => (
          <TextEditor
            initial={c?.value ?? ''}
            max={type === 'email' ? 320 : 60}
            onCancel={close}
            onSave={(v) => saveContact(type, v).then(close)}
          />
        )}
      >
        {c ? <ContactLink type={c.type} value={c.value} /> : null}
      </InlineEdit>
    );
  };
  const fields: Record<string, ReactNode> = {
    firstName: text('firstName', 150),
    lastName: text('lastName', 150),
    companyName: text('companyName', 300),
    jobTitle: text('jobTitle', 200),
    email: contactField('email'),
    phone: contactField('phone'),
    sourceId: (
      <InlineEdit
        label={t('fields.sourceId')}
        editable={editable}
        editor={(close) => (
          <ListSelect
            autoFocus
            list="lead_source"
            value={lead.sourceId}
            onChange={(sourceId) => void save({ sourceId }).then(close)}
          />
        )}
      >
        {source ? label(source.label) : null}
      </InlineEdit>
    ),
    sourceDetail: text('sourceDetail', 300),
    city: text('city', 200),
    countryCode: (
      <InlineEdit
        label={t('fields.countryCode')}
        editable={editable}
        editor={(close) => (
          <CountrySelect
            value={lead.countryCode}
            onChange={(countryCode) => void save({ countryCode }).then(close)}
          />
        )}
      >
        {lead.countryCode ? countryName(lead.countryCode, format.locale) : null}
      </InlineEdit>
    ),
    website: text('website', 500),
    team: (
      <InlineEdit label={t('columns.team')} editable={false} editor={() => null}>
        {lead.team?.name}
      </InlineEdit>
    ),
  };
  for (const f of customFields) {
    fields[customRef(f.key)] = (
      <CustomInlineField
        field={f}
        value={lead.customFields[f.key]}
        refs={lead.customRefs}
        editable={editable}
        onSave={(v) => save({ customFields: { [f.key]: v } })}
      />
    );
  }
  return (
    <div className="flex flex-col">
      <LayoutSections
        layout={layout.data}
        fallback={defaultSections('lead', customFields)}
        fields={fields}
        section={(s, children) => <PlainSection title={s.title}>{children}</PlainSection>}
      />
    </div>
  );
}

function TextEditor({
  initial,
  max,
  onSave,
  onCancel,
}: {
  initial: string;
  max: number;
  onSave: (value: string) => Promise<unknown>;
  onCancel: () => void;
}) {
  const t = useTranslations('ui');
  const [value, setValue] = useState(initial);
  const [saving, setSaving] = useState(false);
  return (
    <form
      className="flex flex-col gap-2 py-1"
      onSubmit={(e) => {
        e.preventDefault();
        setSaving(true);
        onSave(value.trim()).catch(() => setSaving(false));
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onCancel();
      }}
    >
      <Input autoFocus maxLength={max} value={value} onChange={(e) => setValue(e.target.value)} />
      <div className="flex justify-end gap-2">
        <Button size="sm" onClick={onCancel}>
          {t('cancel')}
        </Button>
        <Button size="sm" type="submit" variant="primary" loading={saving}>
          {t('save')}
        </Button>
      </div>
    </form>
  );
}

function TransferDialog({ lead, onClose }: { lead: LeadDto; onClose: () => void }) {
  const t = useTranslations();
  const client = useQueryClient();
  const { showError } = useErrors();
  const [ownerId, setOwnerId] = useState<string | null>(lead.owner.id);
  const [teamId, setTeamId] = useState<string | null>(lead.team?.id ?? null);
  const transfer = useMutation({
    mutationFn: () =>
      api(`leads/${lead.id}/transfer`, {
        method: 'POST',
        body: {
          ...(ownerId && ownerId !== lead.owner.id ? { ownerId } : {}),
          ...(teamId !== (lead.team?.id ?? null) ? { teamId } : {}),
          version: lead.version,
        },
      }),
    onSuccess: () => {
      toast({ title: t('leads.transferred') });
      onClose();
    },
    onError: showError,
    onSettled: () => refreshLeads(client, lead.id),
  });
  const changed = (ownerId && ownerId !== lead.owner.id) || teamId !== (lead.team?.id ?? null);
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('leads.transferTitle', { name: lead.name })}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="primary"
            loading={transfer.isPending}
            disabled={!changed}
            onClick={() => transfer.mutate()}
          >
            {t('leads.transfer')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('leads.columns.owner')}>
          <MemberSelect
            value={ownerId}
            selectedLabel={knownNames.get(ownerId ?? '')}
            onChange={setOwnerId}
          />
        </Field>
        <Field label={t('leads.columns.team')}>
          <TeamSelect value={teamId} onChange={setTeamId} />
        </Field>
      </div>
    </Dialog>
  );
}
