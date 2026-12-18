'use client';

import type { ProposalDto, ProposalRow } from '@crm/contracts';
import { Button, Dialog, Field, Input, Select, toast } from '@crm/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { CurrencySelect } from '@/components/opportunities/create';
import { api } from '@/lib/client-api';
import { proposalEditHref, refreshProposals, useProposalTemplates } from '@/lib/proposals';
import { useFormErrors } from '@/lib/use-form-errors';
import { todayIso } from './bits';

/**
 * Nueva propuesta desde una oportunidad: plantilla, moneda, validez y, si se quiere, las líneas de
 * otra propuesta de la misma oportunidad (docs/ux-ui.md §7.6).
 */
export function CreateProposalDialog({
  opportunity,
  others,
  onClose,
}: {
  opportunity: { id: string; name: string; currency: string | null };
  /** Propuestas de la oportunidad de las que se pueden copiar las líneas. */
  others: Pick<ProposalRow, 'id' | 'number' | 'title' | 'currency'>[];
  onClose: () => void;
}) {
  const t = useTranslations();
  const router = useRouter();
  const client = useQueryClient();
  const errors = useFormErrors();
  const templates = (useProposalTemplates().data ?? []).filter((x) => !x.archived);
  const [title, setTitle] = useState(opportunity.name);
  const [templateId, setTemplateId] = useState('');
  const [currency, setCurrency] = useState(opportunity.currency ?? '');
  const [validUntil, setValidUntil] = useState('');
  const [copyFrom, setCopyFrom] = useState('');
  const create = useMutation({
    mutationFn: () =>
      api<ProposalDto>('proposals', {
        method: 'POST',
        body: {
          opportunityId: opportunity.id,
          title: title.trim() || undefined,
          ...(templateId ? { templateId } : {}),
          ...(currency ? { currency } : {}),
          ...(validUntil ? { validUntil } : {}),
          ...(copyFrom ? { copyFromProposalId: copyFrom } : {}),
        },
      }),
    onSuccess: (p) => {
      toast({ title: t('proposals.created', { number: p.number }) });
      void refreshProposals(client, p.id);
      router.push(proposalEditHref(p.id));
    },
    onError: (error) => errors.fromApi(error),
  });
  const copyable = others.filter((o) => !currency || o.currency === currency);
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('proposals.newFor', { name: opportunity.name })}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button variant="primary" loading={create.isPending} onClick={() => create.mutate()}>
            {t('proposals.create')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('proposals.fields.title')} error={errors.errorOf('title')}>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('proposals.fields.template')} error={errors.errorOf('templateId')}>
            <Select value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
              <option value="">{t('proposals.defaultTemplate')}</option>
              {templates.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('proposals.fields.currency')} error={errors.errorOf('currency')}>
            <CurrencySelect value={currency} onChange={setCurrency} />
          </Field>
        </div>
        <Field
          label={t('proposals.fields.validUntil')}
          hint={t('proposals.validityHint')}
          error={errors.errorOf('validUntil')}
        >
          <Input
            type="date"
            min={todayIso()}
            value={validUntil}
            onChange={(e) => setValidUntil(e.target.value)}
          />
        </Field>
        {copyable.length > 0 ? (
          <Field label={t('proposals.copyFrom')} error={errors.errorOf('copyFromProposalId')}>
            <Select value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)}>
              <option value="">{t('proposals.copyNone')}</option>
              {copyable.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.number} · {o.title}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
      </div>
    </Dialog>
  );
}
