'use client';

import type { CreateOpportunity, OpportunityDto } from '@crm/contracts';
import { Button, Dialog, Field, Input, Select, toast } from '@crm/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { CustomFieldInputs, useCustomFields } from '@/components/customers/custom-fields';
import { CustomerSelect, ListSelect, MemberSelect } from '@/components/customers/pickers';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { knownNames, refreshCustomers, useLookups } from '@/lib/customers';
import {
  openStages,
  opportunityHref,
  refreshOpportunities,
  usePipelines,
} from '@/lib/opportunities';
import { customRef, requiredRefs, useRequirements } from '@/lib/requirements';
import { useFormErrors } from '@/lib/use-form-errors';
import { useLabel } from '@/lib/use-label';
import { DEAL_TYPES } from './bits';

/** Moneda base primero; luego las habilitadas. */
export function CurrencySelect({
  value,
  onChange,
  ...props
}: {
  value: string;
  onChange: (value: string) => void;
  'aria-label'?: string;
}) {
  const { data } = useLookups();
  const currencies = data?.currencies ?? [];
  return (
    <Select {...props} value={value} onChange={(e) => onChange(e.target.value)}>
      {[...new Set([...currencies, ...(value ? [value] : [])])].map((c) => (
        <option key={c} value={c}>
          {c}
        </option>
      ))}
    </Select>
  );
}

/**
 * Alta rápida: nombre, cliente, pipeline, etapa, importe y cierre estimado. El cliente puede venir
 * fijado desde su ficha.
 */
export function CreateOpportunityDialog({
  party,
  defaultPipelineId,
  defaultDealType = 'new_business',
  defaultName = '',
  onClose,
}: {
  party?: { id: string; name: string };
  defaultPipelineId?: string;
  /** Upselling o cross-selling desde un servicio contratado (E9). */
  defaultDealType?: CreateOpportunity['dealType'];
  defaultName?: string;
  onClose: () => void;
}) {
  const t = useTranslations();
  const label = useLabel();
  const router = useRouter();
  const client = useQueryClient();
  const { can, me } = useSession();
  const errors = useFormErrors();
  const pipelines = usePipelines().filter((p) => !p.isArchived);
  const initialPipeline =
    pipelines.find((p) => p.id === defaultPipelineId) ??
    pipelines.find((p) => p.isDefault) ??
    pipelines[0];
  const [name, setName] = useState(defaultName);
  const [partyId, setPartyId] = useState<string | null>(party?.id ?? null);
  const [pipelineId, setPipelineId] = useState(initialPipeline?.id ?? '');
  const [stageId, setStageId] = useState(openStages(initialPipeline)[0]?.id ?? '');
  const [dealType, setDealType] = useState<CreateOpportunity['dealType']>(defaultDealType);
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState(me.organization.baseCurrency ?? '');
  const [expectedCloseDate, setExpectedCloseDate] = useState('');
  const [ownerId, setOwnerId] = useState(me.member.id);
  const [primaryContactId, setPrimaryContactId] = useState<string | null>(null);
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [customValues, setCustomValues] = useState<Record<string, unknown>>({});
  const pipeline = pipelines.find((p) => p.id === pipelineId);
  const stages = openStages(pipeline);
  // Lo que exigen la etapa inicial y el tipo elegidos (E8).
  const required = requiredRefs(useRequirements().data, 'opportunity', [
    { condition: 'stage', value: stageId },
    { condition: 'deal_type', value: dealType },
  ]);
  const customFields = useCustomFields('opportunity')
    .filter((f) => f.showInQuickCreate || f.isRequired || required.has(customRef(f.key)))
    .map((f) => (required.has(customRef(f.key)) ? { ...f, isRequired: true } : f));

  const create = useMutation({
    mutationFn: () => {
      const body: CreateOpportunity = {
        name: name.trim(),
        partyId: partyId ?? '',
        dealType,
        contacts: [],
        ...(pipelineId ? { pipelineId } : {}),
        ...(stageId ? { stageId } : {}),
        ...(amount.trim() ? { amount: amount.trim().replace(',', '.'), currency } : {}),
        ...(expectedCloseDate ? { expectedCloseDate } : {}),
        ...(ownerId !== me.member.id ? { ownerId } : {}),
        ...(primaryContactId ? { primaryContactId } : {}),
        ...(sourceId ? { sourceId } : {}),
        ...(Object.keys(customValues).length > 0 ? { customFields: customValues } : {}),
      };
      return api<OpportunityDto>('opportunities', { method: 'POST', body });
    },
    onSuccess: (o) => {
      knownNames.set(o.id, o.name);
      toast({
        title: t('opportunities.created', { name: o.name }),
        action: {
          label: t('opportunities.open'),
          onClick: () => router.push(opportunityHref(o.id)),
        },
      });
      void refreshOpportunities(client);
      void refreshCustomers(client, o.party.id);
      onClose();
    },
    onError: (error) => {
      errors.fromApi(error);
    },
  });
  const ready = name.trim() !== '' && partyId !== null && stageId !== '';

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      dirty={name.trim() !== '' || amount.trim() !== ''}
      title={t('opportunities.new')}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="primary"
            loading={create.isPending}
            disabled={!ready}
            onClick={() => create.mutate()}
          >
            {t('opportunities.create')}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) create.mutate();
        }}
      >
        <Field label={t('opportunities.fields.name')} required error={errors.errorOf('name')}>
          <Input autoFocus maxLength={300} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('opportunities.fields.party')} required error={errors.errorOf('partyId')}>
          <CustomerSelect
            value={partyId}
            selectedLabel={party?.name}
            disabled={Boolean(party)}
            onChange={setPartyId}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('opportunities.fields.pipeline')} error={errors.errorOf('pipelineId')}>
            <Select
              value={pipelineId}
              onChange={(e) => {
                setPipelineId(e.target.value);
                setStageId(openStages(pipelines.find((p) => p.id === e.target.value))[0]?.id ?? '');
              }}
            >
              {pipelines.map((p) => (
                <option key={p.id} value={p.id}>
                  {label(p.name)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('opportunities.fields.stage')} error={errors.errorOf('stageId')}>
            <Select value={stageId} onChange={(e) => setStageId(e.target.value)}>
              {stages.map((s) => (
                <option key={s.id} value={s.id}>
                  {label(s.name)}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={t('opportunities.fields.amount')}
            required={required.has('amount')}
            error={errors.errorOf('amount')}
          >
            <span className="flex gap-2">
              <Input
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
              <span className="w-24 shrink-0">
                <CurrencySelect
                  aria-label={t('opportunities.fields.currency')}
                  value={currency}
                  onChange={setCurrency}
                />
              </span>
            </span>
          </Field>
          <Field
            label={t('opportunities.fields.expectedCloseDate')}
            required={required.has('expectedCloseDate')}
            error={errors.errorOf('expectedCloseDate')}
          >
            <Input
              type="date"
              value={expectedCloseDate}
              onChange={(e) => setExpectedCloseDate(e.target.value)}
            />
          </Field>
          <Field label={t('opportunities.fields.dealType')}>
            <Select
              value={dealType}
              onChange={(e) => setDealType(e.target.value as typeof dealType)}
            >
              {DEAL_TYPES.map((d) => (
                <option key={d} value={d}>
                  {t(`opportunities.dealTypes.${d}`)}
                </option>
              ))}
            </Select>
          </Field>
          {can('opportunities.assign') ? (
            <Field label={t('opportunities.columns.owner')} error={errors.errorOf('ownerId')}>
              <MemberSelect
                value={ownerId}
                selectedLabel={
                  ownerId === me.member.id ? me.member.displayName : knownNames.get(ownerId)
                }
                onChange={(v) => v && setOwnerId(v)}
              />
            </Field>
          ) : null}
          {required.has('primaryContactId') ? (
            <Field
              label={t('opportunities.fields.primaryContact')}
              required
              error={errors.errorOf('primaryContactId')}
            >
              <CustomerSelect
                kind="person"
                value={primaryContactId}
                onChange={setPrimaryContactId}
              />
            </Field>
          ) : null}
          {required.has('sourceId') ? (
            <Field
              label={t('opportunities.columns.sourceId')}
              required
              error={errors.errorOf('sourceId')}
            >
              <ListSelect list="lead_source" value={sourceId} onChange={setSourceId} />
            </Field>
          ) : null}
        </div>
        <CustomFieldInputs
          fields={customFields}
          values={customValues}
          onChange={setCustomValues}
          errorOf={errors.errorOf}
        />
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
