'use client';

import {
  BASE_CURRENCY_CHANGE_DAYS,
  type BaseCurrencyChangeDto,
  type BaseCurrencyPreview,
  type Currencies,
  type UpdateCurrencyPolicy,
} from '@crm/contracts';
import {
  Badge,
  Banner,
  Button,
  Card,
  Checkbox,
  Dialog,
  Field,
  Select,
  Switch,
  toast,
} from '@crm/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, Replace } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';
import { currencyName } from '@/lib/intl';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';

const KEY = ['settings', 'currencies'];

/** E13: política de conversión de los informes y tasas automáticas (D09). */
export function CurrencyPolicyCard({ data }: { data: Currencies }) {
  const t = useTranslations('currencies.policy');
  const format = useFormat();
  const client = useQueryClient();
  const { showError } = useErrors();
  const save = useMutation({
    mutationFn: (body: UpdateCurrencyPolicy) =>
      api<Currencies>('settings/currency-policy', { method: 'PATCH', body }),
    onSuccess: (next) => {
      client.setQueryData(KEY, next);
      toast({ title: t('saved') });
    },
    onError: showError,
  });
  const sync = useMutation({
    mutationFn: () => api<Currencies>('settings/currency-policy/sync', { method: 'POST' }),
    onSuccess: (next) => {
      client.setQueryData(KEY, next);
      toast({ title: t('synced') });
    },
    onError: showError,
  });
  const { policy, rateSync } = data;
  return (
    <Card className="mt-6" title={t('title')}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('closed')} hint={t(`closedHint.${policy.closed}`)}>
          <Select
            value={policy.closed}
            disabled={save.isPending}
            onChange={(e) => save.mutate({ closed: e.target.value as 'close' | 'current' })}
          >
            <option value="close">{t('closedOptions.close')}</option>
            <option value="current">{t('closedOptions.current')}</option>
          </Select>
        </Field>
        <Field label={t('missing')} hint={t(`missingHint.${policy.missing}`)}>
          <Select
            value={policy.missing}
            disabled={save.isPending}
            onChange={(e) => save.mutate({ missing: e.target.value as 'previous' | 'none' })}
          >
            <option value="previous">{t('missingOptions.previous')}</option>
            <option value="none">{t('missingOptions.none')}</option>
          </Select>
        </Field>
      </div>
      <div className="border-line mt-4 border-t pt-4">
        {rateSync.provider ? (
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm">
              <Switch
                checked={rateSync.enabled}
                disabled={save.isPending}
                onCheckedChange={(on) => save.mutate({ rateSyncEnabled: on })}
              />
              {t('autoRates', { provider: rateSync.provider })}
            </label>
            {rateSync.enabled ? (
              <Button
                size="sm"
                icon={RefreshCw}
                loading={sync.isPending}
                onClick={() => sync.mutate()}
              >
                {t('syncNow')}
              </Button>
            ) : null}
            <span className="text-ink-3 text-xs">
              {rateSync.syncedAt
                ? t('syncedAt', { date: format.dateTime(rateSync.syncedAt) })
                : t('neverSynced')}
            </span>
          </div>
        ) : (
          <p className="text-ink-3 text-sm">{t('noProvider')}</p>
        )}
        <p className="text-ink-3 mt-2 text-xs">{t('manualWins')}</p>
      </div>
    </Card>
  );
}

/** E13: cambio de moneda base. Reconvierte con la tasa de cada fecha; bloquea si faltan tasas. */
export function BaseCurrencyCard({ data }: { data: Currencies }) {
  const t = useTranslations('currencies.baseChange');
  const locale = useLocale();
  const format = useFormat();
  const [open, setOpen] = useState(false);
  const { last, nextAllowedAt } = data.baseChange;
  const running = last && (last.status === 'pending' || last.status === 'running');
  return (
    <Card className="mt-6" title={t('title')}>
      <p className="text-ink-2 text-sm">{t('description', { days: BASE_CURRENCY_CHANGE_DAYS })}</p>
      {last ? (
        <p className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <Badge
            tone={last.status === 'done' ? 'ok' : last.status === 'failed' ? 'danger' : 'accent'}
          >
            {t(`status.${last.status}`)}
          </Badge>
          {t('last', {
            from: currencyName(last.from, locale),
            to: currencyName(last.to, locale),
            date: format.dateTime(last.finishedAt ?? last.requestedAt),
          })}
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button
          icon={Replace}
          disabled={Boolean(running) || data.currencies.length === 0}
          onClick={() => setOpen(true)}
        >
          {t('start')}
        </Button>
        {nextAllowedAt && new Date(nextAllowedAt) > format.now ? (
          <span className="text-ink-3 text-xs">
            {t('nextAllowed', { date: format.dateTime(nextAllowedAt) })}
          </span>
        ) : null}
      </div>
      {open ? <BaseCurrencyWizard data={data} onClose={() => setOpen(false)} /> : null}
    </Card>
  );
}

function BaseCurrencyWizard({ data, onClose }: { data: Currencies; onClose: () => void }) {
  const t = useTranslations('currencies.baseChange');
  const tc = useTranslations('common');
  const locale = useLocale();
  const format = useFormat();
  const client = useQueryClient();
  const { showError } = useErrors();
  const [to, setTo] = useState(data.currencies[0]?.currency ?? '');
  const [confirmed, setConfirmed] = useState(false);
  const preview = useQuery({
    queryKey: ['settings', 'base-currency', to],
    queryFn: () =>
      api<BaseCurrencyPreview>(`settings/base-currency/preview?to=${encodeURIComponent(to)}`),
    enabled: Boolean(to),
  });
  const start = useMutation({
    mutationFn: () =>
      api<BaseCurrencyChangeDto>('settings/base-currency', {
        method: 'POST',
        body: { to, confirm: true },
      }),
    onSuccess: async () => {
      toast({ title: t('started') });
      await client.invalidateQueries({ queryKey: KEY });
      onClose();
    },
    onError: showError,
  });
  const p = preview.data;
  const day = (d: string) => format.day(d);
  const blocked = !p || p.blockers.length > 0;
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('wizardTitle')}
      footer={
        <>
          <Button onClick={onClose}>{tc('cancel')}</Button>
          <Button
            variant="danger"
            disabled={blocked || !confirmed}
            loading={start.isPending}
            onClick={() => start.mutate()}
          >
            {t('confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('newBase')}>
          <Select
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              setConfirmed(false);
            }}
          >
            {data.currencies.map((c) => (
              <option key={c.currency} value={c.currency}>
                {currencyName(c.currency, locale)}
              </option>
            ))}
          </Select>
        </Field>
        {preview.error ? (
          <LoadError error={preview.error} retry={preview.refetch} />
        ) : !p ? null : (
          <>
            {p.blockers.map((b) => (
              <Banner key={b} tone={b === 'missing_rates' || b === 'no_rate' ? 'warn' : 'info'}>
                {t(`blockers.${b}`, {
                  first: p.firstRate ? day(p.firstRate) : '',
                  earliest: p.earliestNeeded ? day(p.earliestNeeded) : '',
                  date: p.nextAllowedAt ? format.dateTime(p.nextAllowedAt) : '',
                  currency: currencyName(to, locale),
                })}
              </Banner>
            ))}
            {Object.keys(p.counts).length > 0 ? (
              <div>
                <p className="mb-1 text-sm font-medium">{t('counts')}</p>
                <ul className="text-ink-2 grid grid-cols-2 gap-x-4 text-sm">
                  {Object.entries(p.counts).map(([k, n]) => (
                    <li key={k}>{t(`tables.${k}`, { count: n })}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {p.blockers.length === 0 ? (
              <>
                <Banner tone="warn">{t('warning')}</Banner>
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={confirmed} onCheckedChange={(v) => setConfirmed(v === true)} />
                  {t('understand', {
                    from: p.from ? currencyName(p.from, locale) : '',
                    to: currencyName(to, locale),
                  })}
                </label>
              </>
            ) : null}
          </>
        )}
      </div>
    </Dialog>
  );
}
