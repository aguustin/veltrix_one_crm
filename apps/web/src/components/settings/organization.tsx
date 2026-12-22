'use client';

import {
  UpdateOrganizationSettingsSchema,
  type OrganizationSettings,
  type UpdateOrganizationSettings,
} from '@crm/contracts';
import { Button, Card, Combobox, Field, Input, PageHeader, Select, Skeleton, toast } from '@crm/ui';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useReminderText } from '@/components/activities/form';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';
import { currencyOptions, monthName, timeZoneOptions, weekdayName } from '@/lib/intl';
import { useErrors } from '@/lib/use-errors';

const KEY = ['settings', 'organization'];
const REMINDERS = [0, 5, 10, 15, 30, 60, 120, 1440];

export function OrganizationSettingsPage() {
  const t = useTranslations();
  const query = useQuery({
    queryKey: KEY,
    queryFn: () => api<OrganizationSettings>('settings/organization'),
    // Un refresco automático no debe pisar lo que se está editando.
    refetchOnWindowFocus: false,
  });
  return (
    <>
      <PageHeader title={t('settings.organization')} description={t('organization.description')} />
      {query.error ? (
        <LoadError error={query.error} retry={query.refetch} />
      ) : query.data ? (
        <OrganizationForm key={query.data.version} settings={query.data} />
      ) : (
        <Card className="max-w-160">
          <Skeleton className="h-60 w-full" />
        </Card>
      )}
    </>
  );
}

const toForm = (s: OrganizationSettings): UpdateOrganizationSettings => ({
  baseCurrency: s.baseCurrency ?? undefined,
  defaultLocale: s.defaultLocale,
  timezone: s.timezone,
  fiscalYearStartMonth: s.fiscalYearStartMonth,
  weekStart: s.weekStart,
  defaultReminderMinutes: s.defaultReminderMinutes,
  version: s.version,
});

export function OrganizationForm({
  settings,
  onSaved,
}: {
  settings: OrganizationSettings;
  onSaved?: () => void;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { showError, fieldError } = useErrors();
  const currencies = useMemo(() => currencyOptions(locale), [locale]);
  const zones = useMemo(timeZoneOptions, []);
  const { control, register, handleSubmit, formState } = useForm({
    resolver: zodResolver(UpdateOrganizationSettingsSchema),
    defaultValues: toForm(settings),
  });
  const { errors, isDirty } = formState;
  const reminderText = useReminderText();
  const reminders = [...new Set([...REMINDERS, settings.defaultReminderMinutes ?? 0])].sort(
    (a, b) => a - b,
  );
  const save = useMutation({
    mutationFn: (body: UpdateOrganizationSettings) =>
      api<OrganizationSettings>('settings/organization', { method: 'PATCH', body }),
    onSuccess: (data) => {
      queryClient.setQueryData(KEY, data);
      void queryClient.invalidateQueries({ queryKey: ['settings', 'currencies'] });
      void queryClient.invalidateQueries({ queryKey: ['lookups'] });
      toast({ title: t('common.saved') });
      router.refresh();
      onSaved?.();
    },
    onError: showError,
  });

  return (
    <form onSubmit={handleSubmit((v) => save.mutate(v))} noValidate>
      <Card
        className="max-w-160"
        footer={
          <Button
            type="submit"
            variant="primary"
            disabled={!isDirty && !onSaved}
            loading={save.isPending}
          >
            {t('common.save')}
          </Button>
        }
      >
        <div className="grid gap-5 sm:grid-cols-2">
          <Field
            label={t('common.name')}
            hint={t('organization.nameHint')}
            className="sm:col-span-2"
          >
            <Input value={settings.name} readOnly disabled />
          </Field>
          <Field
            label={t('organization.baseCurrency')}
            hint={t(
              settings.baseCurrencyLocked
                ? 'validation.base_currency_locked'
                : 'organization.baseCurrencyHint',
            )}
            className="sm:col-span-2"
            error={fieldError(errors.baseCurrency)}
          >
            <Controller
              control={control}
              name="baseCurrency"
              render={({ field }) => (
                <Combobox
                  options={currencies}
                  value={field.value ?? null}
                  onChange={(v) => field.onChange(v ?? undefined)}
                  disabled={settings.baseCurrencyLocked}
                />
              )}
            />
          </Field>
          <Field label={t('organization.defaultLocale')}>
            <Select {...register('defaultLocale')}>
              <option value="es">{t('preferences.languageEs')}</option>
              <option value="en">{t('preferences.languageEn')}</option>
            </Select>
          </Field>
          <Field label={t('organization.timezone')} error={fieldError(errors.timezone)}>
            <Controller
              control={control}
              name="timezone"
              render={({ field }) => (
                <Combobox
                  options={zones}
                  value={field.value ?? null}
                  onChange={field.onChange}
                  selectedLabel={field.value}
                />
              )}
            />
          </Field>
          <Field label={t('organization.fiscalYearStartMonth')}>
            <Select {...register('fiscalYearStartMonth', { valueAsNumber: true })}>
              {Array.from({ length: 12 }, (_, i) => (
                <option key={i} value={i + 1}>
                  {monthName(i + 1, locale)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('organization.weekStart')}>
            <Select {...register('weekStart', { valueAsNumber: true })}>
              {Array.from({ length: 7 }, (_, i) => (
                <option key={i} value={i + 1}>
                  {weekdayName(i + 1, locale)}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={t('organization.defaultReminder')}
            hint={t('organization.defaultReminderHint')}
            error={fieldError(errors.defaultReminderMinutes)}
          >
            <Select
              {...register('defaultReminderMinutes', {
                setValueAs: (v: string | number | null) =>
                  v === '' || v === null ? null : Number(v),
              })}
            >
              <option value="">{t('activities.noReminders')}</option>
              {reminders.map((m) => (
                <option key={m} value={m}>
                  {reminderText(m, false)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </Card>
    </form>
  );
}
