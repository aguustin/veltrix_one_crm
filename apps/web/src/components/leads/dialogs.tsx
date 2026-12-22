'use client';

import type {
  ConvertLead,
  ConvertResult,
  CustomerRef,
  LeadDto,
  LeadDuplicate,
} from '@crm/contracts';
import {
  Button,
  Checkbox,
  ConfirmDialog,
  Dialog,
  Field,
  Input,
  Segmented,
  Select,
  Textarea,
  toast,
} from '@crm/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { KindIcon } from '@/components/customers/bits';
import { CurrencySelect } from '@/components/opportunities/create';
import {
  CustomerSelect,
  ListSelect,
  MemberSelect,
  useListValues,
} from '@/components/customers/pickers';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { knownNames, refreshCustomers } from '@/lib/customers';
import { refreshLeads, useLeadAction } from '@/lib/leads';
import {
  openStages,
  opportunityHref,
  refreshOpportunities,
  usePipelines,
} from '@/lib/opportunities';
import { useWithRequirements } from '@/components/requirements-gate';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { useLabel } from '@/lib/use-label';

/** Motivo obligatorio y comentario (docs/ux-ui.md §7.3). */
export function DisqualifyDialog({
  leads,
  onClose,
  onDone,
}: {
  /** Un lead (con su versión) o varios desde la acción masiva. */
  leads: { id: string; version?: number }[];
  onClose: () => void;
  onDone?: () => void;
}) {
  const t = useTranslations();
  const client = useQueryClient();
  const { showError } = useErrors();
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const noReasons = !useListValues('disqualify_reason').some((v) => v.isActive);
  const withRequirements = useWithRequirements();
  const count = leads.length;
  const save = useMutation({
    mutationFn: async () => {
      const body = { reasonId, comment: comment.trim() || null };
      const [one] = leads;
      if (count === 1 && one?.version !== undefined) {
        await withRequirements('lead', one.id, (version) =>
          api(`leads/${one.id}/disqualify`, {
            method: 'POST',
            body: { ...body, version: version ?? one.version },
          }),
        );
        return { done: [one.id], failed: [] };
      }
      return api<{ done: string[]; failed: unknown[] }>('leads/bulk', {
        method: 'POST',
        body: { ids: leads.map((l) => l.id), action: { type: 'disqualify', ...body } },
      });
    },
    onSuccess: ({ done, failed }) => {
      toast({
        title: t('leads.disqualified', { count: done.length }),
        ...(failed.length > 0
          ? { description: t('leads.bulk.failed', { count: failed.length }) }
          : {}),
      });
      onDone?.();
      onClose();
    },
    onError: showError,
    onSettled: () => refreshLeads(client),
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('leads.disqualifyTitle', { count })}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="danger"
            loading={save.isPending}
            disabled={!reasonId}
            onClick={() => save.mutate()}
          >
            {t('leads.disqualify')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field
          label={t('leads.fields.disqualifyReasonId')}
          required
          hint={noReasons ? t('leads.noDisqualifyReasons') : undefined}
        >
          <ListSelect list="disqualify_reason" value={reasonId} onChange={setReasonId} />
        </Field>
        <Field label={t('leads.fields.disqualifyComment')}>
          <Textarea maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}

/** Un descartado vuelve al estado inicial. */
export function ReopenDialog({ lead, onClose }: { lead: LeadDto; onClose: () => void }) {
  const t = useTranslations('leads');
  const reopen = useLeadAction<{ version: number }>((id) => `leads/${id}/reopen`);
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('reopenTitle')}
      description={t('reopenBody')}
      confirmLabel={t('reopen')}
      loading={reopen.isPending}
      onConfirm={() =>
        reopen.mutate({ id: lead.id, version: lead.version }, { onSuccess: onClose })
      }
    />
  );
}

type Mode = 'create' | 'link' | 'none';

/**
 * Conversión (F01): persona y/o empresa, nuevas o existentes, en un solo paso. Lo que se crea queda
 * como prospecto; el historial del lead pasa a verse también en los registros resultantes.
 */
export function ConvertDialog({ lead, onClose }: { lead: LeadDto; onClose: () => void }) {
  const t = useTranslations();
  const router = useRouter();
  const client = useQueryClient();
  const { can, me } = useSession();
  const label = useLabel();
  const errors = useFormErrors();
  const pipelines = usePipelines().filter((p) => !p.isArchived);
  const duplicates = useQuery({
    queryKey: ['lead', lead.id, 'duplicates'],
    queryFn: () => api<{ items: LeadDuplicate[] }>(`leads/${lead.id}/duplicates`),
    select: (d) =>
      d.items.flatMap((x) => (x.customer && !x.customer.restricted ? [x.customer] : [])),
  });
  const suggested = (kind: 'person' | 'company') =>
    duplicates.data?.find((c) => c.kind === kind) ?? null;
  const hasPerson = Boolean(lead.firstName || lead.lastName);

  const [personMode, setPersonMode] = useState<Mode>(hasPerson ? 'create' : 'none');
  const [companyMode, setCompanyMode] = useState<Mode>(lead.companyName ? 'create' : 'none');
  const [person, setPerson] = useState({
    firstName: lead.firstName ?? '',
    lastName: lead.lastName ?? '',
    jobTitle: lead.jobTitle ?? '',
  });
  const [company, setCompany] = useState({
    name: lead.companyName ?? '',
    website: lead.website ?? '',
  });
  const [personId, setPersonId] = useState<string | null>(null);
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [ownerId, setOwnerId] = useState<string>(lead.owner.id);
  // Oportunidad opcional, en el mismo paso.
  const defaultPipeline = pipelines.find((p) => p.isDefault) ?? pipelines[0];
  const [withOpportunity, setWithOpportunity] = useState(false);
  const [opportunity, setOpportunity] = useState({
    name: lead.companyName || lead.name,
    pipelineId: defaultPipeline?.id ?? '',
    stageId: openStages(defaultPipeline)[0]?.id ?? '',
    amount: '',
    currency: me.organization.baseCurrency ?? '',
    expectedCloseDate: '',
  });
  const opportunityStages = openStages(pipelines.find((p) => p.id === opportunity.pipelineId));

  const pick = (kind: 'person' | 'company', match: CustomerRef) => {
    knownNames.set(match.id, match.name);
    if (kind === 'person') {
      setPersonMode('link');
      setPersonId(match.id);
    } else {
      setCompanyMode('link');
      setCompanyId(match.id);
    }
  };

  const body = (): ConvertLead => ({
    person:
      personMode === 'create'
        ? {
            mode: 'create',
            firstName: person.firstName.trim(),
            lastName: person.lastName.trim() || null,
            jobTitle: person.jobTitle.trim() || null,
          }
        : personMode === 'link' && personId
          ? { mode: 'link', id: personId }
          : null,
    company:
      companyMode === 'create'
        ? { mode: 'create', name: company.name.trim(), website: company.website.trim() || null }
        : companyMode === 'link' && companyId
          ? { mode: 'link', id: companyId }
          : null,
    opportunity: withOpportunity
      ? {
          name: opportunity.name.trim(),
          ...(opportunity.pipelineId ? { pipelineId: opportunity.pipelineId } : {}),
          ...(opportunity.stageId ? { stageId: opportunity.stageId } : {}),
          ...(opportunity.amount.trim()
            ? {
                amount: opportunity.amount.trim().replace(',', '.'),
                currency: opportunity.currency || null,
              }
            : {}),
          ...(opportunity.expectedCloseDate
            ? { expectedCloseDate: opportunity.expectedCloseDate }
            : {}),
        }
      : null,
    ...(ownerId !== lead.owner.id ? { ownerId } : {}),
    version: lead.version,
  });
  const convert = useMutation({
    mutationFn: () =>
      api<ConvertResult>(`leads/${lead.id}/convert`, { method: 'POST', body: body() }),
    onSuccess: (result) => {
      const target = result.person ?? result.company;
      toast({ title: t('leads.convertedToast', { name: target?.name ?? lead.name }) });
      void refreshLeads(client, lead.id);
      void refreshCustomers(client);
      if (result.opportunity) void refreshOpportunities(client);
      onClose();
      if (result.opportunity) router.push(opportunityHref(result.opportunity.id));
      else if (target) router.push(`/customers/${target.id}`);
    },
    onError: (error) => {
      errors.fromApi(error);
    },
  });
  const ready =
    (personMode === 'create'
      ? person.firstName.trim() !== ''
      : personMode === 'link'
        ? personId
        : true) &&
    (companyMode === 'create'
      ? company.name.trim() !== ''
      : companyMode === 'link'
        ? companyId
        : true) &&
    (personMode !== 'none' || companyMode !== 'none') &&
    (!withOpportunity || opportunity.name.trim() !== '');

  const modes = (kind: 'person' | 'company') =>
    (['create', 'link', 'none'] as const).map((m) => ({
      value: m,
      label: m === 'none' ? t(`leads.convert.none.${kind}`) : t(`leads.convert.${m}`),
    }));

  return (
    <Dialog
      open
      size="lg"
      onOpenChange={(open) => !open && onClose()}
      title={t('leads.convert.title', { name: lead.name })}
      description={t('leads.convert.body')}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="primary"
            loading={convert.isPending}
            disabled={!ready}
            onClick={() => convert.mutate()}
          >
            {t('leads.convert.action')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-6">
        <section className="flex flex-col gap-3" aria-label={t('customers.kinds.person')}>
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <KindIcon kind="person" />
            {t('customers.kinds.person')}
          </h3>
          <Segmented
            label={t('customers.kinds.person')}
            value={personMode}
            onChange={setPersonMode}
            options={modes('person')}
          />
          {personMode === 'create' ? (
            <div className="grid gap-3 sm:grid-cols-3">
              <Field
                label={t('customers.fields.firstName')}
                required
                error={errors.errorOf('person.firstName')}
              >
                <Input
                  maxLength={150}
                  value={person.firstName}
                  onChange={(e) => setPerson({ ...person, firstName: e.target.value })}
                />
              </Field>
              <Field label={t('customers.fields.lastName')}>
                <Input
                  maxLength={150}
                  value={person.lastName}
                  onChange={(e) => setPerson({ ...person, lastName: e.target.value })}
                />
              </Field>
              <Field label={t('customers.fields.jobTitle')}>
                <Input
                  maxLength={150}
                  value={person.jobTitle}
                  onChange={(e) => setPerson({ ...person, jobTitle: e.target.value })}
                />
              </Field>
            </div>
          ) : personMode === 'link' ? (
            <Field label={t('leads.convert.existing')} error={errors.errorOf('person.id')}>
              <CustomerSelect kind="person" value={personId} onChange={setPersonId} />
            </Field>
          ) : null}
          <Suggestion match={suggested('person')} onPick={(m) => pick('person', m)} />
        </section>

        <section className="flex flex-col gap-3" aria-label={t('customers.kinds.company')}>
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <KindIcon kind="company" />
            {t('customers.kinds.company')}
          </h3>
          <Segmented
            label={t('customers.kinds.company')}
            value={companyMode}
            onChange={setCompanyMode}
            options={modes('company')}
          />
          {companyMode === 'create' ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label={t('customers.fields.name')}
                required
                error={errors.errorOf('company.name')}
              >
                <Input
                  maxLength={300}
                  value={company.name}
                  onChange={(e) => setCompany({ ...company, name: e.target.value })}
                />
              </Field>
              <Field label={t('customers.fields.website')}>
                <Input
                  maxLength={500}
                  value={company.website}
                  onChange={(e) => setCompany({ ...company, website: e.target.value })}
                />
              </Field>
            </div>
          ) : companyMode === 'link' ? (
            <Field label={t('leads.convert.existing')} error={errors.errorOf('company.id')}>
              <CustomerSelect kind="company" value={companyId} onChange={setCompanyId} />
            </Field>
          ) : null}
          <Suggestion match={suggested('company')} onPick={(m) => pick('company', m)} />
        </section>

        {can('opportunities.create') && pipelines.length > 0 ? (
          <section className="flex flex-col gap-3" aria-label={t('leads.convert.opportunity')}>
            <label className="flex items-center gap-2 text-sm font-semibold">
              <Checkbox
                checked={withOpportunity}
                onCheckedChange={(v) => setWithOpportunity(v === true)}
              />
              {t('leads.convert.opportunity')}
            </label>
            {withOpportunity ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field
                  label={t('opportunities.fields.name')}
                  required
                  error={errors.errorOf('opportunity.name')}
                  className="sm:col-span-2"
                >
                  <Input
                    maxLength={300}
                    value={opportunity.name}
                    onChange={(e) => setOpportunity({ ...opportunity, name: e.target.value })}
                  />
                </Field>
                <Field label={t('opportunities.fields.pipeline')}>
                  <Select
                    value={opportunity.pipelineId}
                    onChange={(e) =>
                      setOpportunity({
                        ...opportunity,
                        pipelineId: e.target.value,
                        stageId:
                          openStages(pipelines.find((p) => p.id === e.target.value))[0]?.id ?? '',
                      })
                    }
                  >
                    {pipelines.map((p) => (
                      <option key={p.id} value={p.id}>
                        {label(p.name)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={t('opportunities.fields.stage')}>
                  <Select
                    value={opportunity.stageId}
                    onChange={(e) => setOpportunity({ ...opportunity, stageId: e.target.value })}
                  >
                    {opportunityStages.map((s) => (
                      <option key={s.id} value={s.id}>
                        {label(s.name)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field
                  label={t('opportunities.fields.amount')}
                  error={errors.errorOf('opportunity.amount')}
                >
                  <span className="flex gap-2">
                    <Input
                      inputMode="decimal"
                      value={opportunity.amount}
                      onChange={(e) => setOpportunity({ ...opportunity, amount: e.target.value })}
                    />
                    <span className="w-24 shrink-0">
                      <CurrencySelect
                        aria-label={t('opportunities.fields.currency')}
                        value={opportunity.currency}
                        onChange={(currency) => setOpportunity({ ...opportunity, currency })}
                      />
                    </span>
                  </span>
                </Field>
                <Field label={t('opportunities.fields.expectedCloseDate')}>
                  <Input
                    type="date"
                    value={opportunity.expectedCloseDate}
                    onChange={(e) =>
                      setOpportunity({ ...opportunity, expectedCloseDate: e.target.value })
                    }
                  />
                </Field>
              </div>
            ) : null}
          </section>
        ) : null}

        {can('customers.assign') ? (
          <Field label={t('leads.convert.owner')} hint={t('leads.convert.ownerHint')}>
            <MemberSelect
              value={ownerId}
              selectedLabel={knownNames.get(ownerId)}
              onChange={(v) => v && setOwnerId(v)}
            />
          </Field>
        ) : null}
      </div>
    </Dialog>
  );
}

/** "Ya existe: Norte SA" con un botón para vincularlo en lugar de crear otro. */
function Suggestion({
  match,
  onPick,
}: {
  match: CustomerRef | null;
  onPick: (match: CustomerRef) => void;
}) {
  const t = useTranslations('leads.convert');
  if (!match) return null;
  return (
    <p className="bg-muted flex flex-wrap items-center gap-2 rounded-md px-3 py-2 text-sm">
      <KindIcon kind={match.kind} />
      <span>{t('suggestion', { name: match.name })}</span>
      <Button size="sm" variant="tertiary" onClick={() => onPick(match)}>
        {t('useSuggestion')}
      </Button>
    </p>
  );
}
