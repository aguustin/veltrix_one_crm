'use client';

import type { HealthRules, RenewalSettings } from '@crm/contracts';
import { Button, Field, Input, PageHeader, Select, Skeleton, toast } from '@crm/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';
import { usePipelines } from '@/lib/opportunities';
import { useRenewalSettings } from '@/lib/renewals';
import { useFormErrors } from '@/lib/use-form-errors';
import { useLabel } from '@/lib/use-label';

const RULES: (keyof HealthRules)[] = [
  'atRiskNoInteractionDays',
  'overdueRenewalGraceDays',
  'activeWonMonths',
];

/** Renovaciones y salud del cliente: pipeline, aviso por defecto y umbrales de D04. */
export function RenewalSettingsPage() {
  const t = useTranslations('settings.renewalsPage');
  const settings = useRenewalSettings();
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      {settings.error ? (
        <LoadError error={settings.error} retry={settings.refetch} />
      ) : !settings.data ? (
        <Skeleton className="h-48" />
      ) : (
        <Form key={settings.data.version} settings={settings.data} />
      )}
    </>
  );
}

function Form({ settings }: { settings: RenewalSettings }) {
  const t = useTranslations('settings.renewalsPage');
  const ui = useTranslations('ui');
  const label = useLabel();
  const client = useQueryClient();
  const errors = useFormErrors();
  const pipelines = usePipelines().filter(
    (p) => !p.isArchived || p.id === settings.renewalPipelineId,
  );
  const [pipelineId, setPipelineId] = useState(settings.renewalPipelineId ?? '');
  const [notice, setNotice] = useState(String(settings.renewalNoticeDays));
  const [rules, setRules] = useState<Record<keyof HealthRules, string>>({
    atRiskNoInteractionDays: String(settings.health.atRiskNoInteractionDays),
    overdueRenewalGraceDays: String(settings.health.overdueRenewalGraceDays),
    activeWonMonths: String(settings.health.activeWonMonths),
  });
  const save = useMutation({
    mutationFn: () =>
      api<RenewalSettings>('renewals/settings', {
        method: 'PUT',
        body: {
          renewalPipelineId: pipelineId || null,
          renewalNoticeDays: Number(notice),
          health: {
            atRiskNoInteractionDays: Number(rules.atRiskNoInteractionDays),
            overdueRenewalGraceDays: Number(rules.overdueRenewalGraceDays),
            activeWonMonths: Number(rules.activeWonMonths),
          },
          version: settings.version,
        },
      }),
    onSuccess: (s) => {
      client.setQueryData(['renewal-settings'], s);
      void client.invalidateQueries({ queryKey: ['health'] });
      toast({ title: t('saved') });
    },
    onError: errors.fromApi,
  });
  return (
    <div className="flex max-w-120 flex-col gap-6">
      <section className="flex flex-col gap-4">
        <h2 className="font-semibold">{t('renewalsSection')}</h2>
        <Field
          label={t('pipeline')}
          hint={t('pipelineHint')}
          error={errors.errorOf('renewalPipelineId')}
        >
          <Select value={pipelineId} onChange={(e) => setPipelineId(e.target.value)}>
            <option value="">{t('defaultPipeline')}</option>
            {pipelines.map((p) => (
              <option key={p.id} value={p.id}>
                {label(p.name)}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label={t('noticeDays')}
          hint={t('noticeHint')}
          error={errors.errorOf('renewalNoticeDays')}
        >
          <Input
            type="number"
            min={0}
            max={365}
            className="w-28"
            value={notice}
            onChange={(e) => setNotice(e.target.value)}
          />
        </Field>
      </section>
      <section className="flex flex-col gap-4">
        <h2 className="font-semibold">{t('healthSection')}</h2>
        <p className="text-ink-2 text-sm">{t('healthHint')}</p>
        {RULES.map((r) => (
          <Field
            key={r}
            label={t(`rules.${r}`)}
            hint={t(`rulesHint.${r}`)}
            error={errors.errorOf(`health.${r}`)}
          >
            <Input
              type="number"
              min={r === 'overdueRenewalGraceDays' ? 0 : 1}
              className="w-28"
              value={rules[r]}
              onChange={(e) => setRules({ ...rules, [r]: e.target.value })}
            />
          </Field>
        ))}
      </section>
      <div>
        <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
          {ui('save')}
        </Button>
      </div>
    </div>
  );
}
