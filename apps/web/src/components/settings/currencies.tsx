'use client';

import type { Currencies, ExchangeRateDto } from '@crm/contracts';
import { UpsertRateSchema } from '@crm/contracts';
import {
  Badge,
  Banner,
  Button,
  buttonClass,
  Combobox,
  ConfirmDialog,
  DataTable,
  Dialog,
  Drawer,
  EmptyState,
  Field,
  IconButton,
  Input,
  Menu,
  MenuItem,
  MenuSeparator,
  PageHeader,
  Skeleton,
  toast,
  type ColumnDef,
} from '@crm/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Coins, Ellipsis, History, Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { currencyName, currencyOptions } from '@/lib/intl';
import { useErrors } from '@/lib/use-errors';
import { BaseCurrencyCard, CurrencyPolicyCard } from './currency-policy';

type Row = Currencies['currencies'][number];
const KEY = ['settings', 'currencies'];

/** La fecha de una tasa es un día de calendario: se muestra sin convertir de zona horaria. */
function useDay() {
  const format = useFormatter();
  return (date: string) =>
    format.dateTime(new Date(`${date}T00:00:00Z`), { dateStyle: 'medium', timeZone: 'UTC' });
}

/**
 * Las tasas llegan como texto para no perder precisión. Sólo se adapta el separador decimal.
 */
function useRateText() {
  const locale = useLocale();
  const separator = locale === 'es' ? ',' : '.';
  return (rate: string) => rate.replace('.', separator);
}

export function CurrenciesPage() {
  const t = useTranslations();
  const locale = useLocale();
  const { can } = useSession();
  const day = useDay();
  const rateText = useRateText();
  const queryClient = useQueryClient();
  const { showError } = useErrors();
  const [adding, setAdding] = useState(false);
  const [openRates, setOpenRates] = useState<string | null>(null);
  const [disabling, setDisabling] = useState<string | null>(null);
  const query = useQuery({
    queryKey: KEY,
    queryFn: () => api<Currencies>('settings/currencies'),
  });
  const disable = useMutation({
    mutationFn: (currency: string) =>
      api<Currencies>(`settings/currencies/${currency}`, { method: 'DELETE' }),
    onSuccess: (data) => {
      queryClient.setQueryData(KEY, data);
      toast({ title: t('currencies.disabled') });
    },
    onError: showError,
    onSettled: () => setDisabling(null),
  });

  const header = (
    <PageHeader
      title={t('settings.currencies')}
      description={t('currencies.description')}
      actions={
        query.data?.currencies.length ? (
          <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>
            {t('currencies.add')}
          </Button>
        ) : null
      }
    />
  );
  if (query.error)
    return (
      <>
        {header}
        <LoadError error={query.error} retry={query.refetch} />
      </>
    );
  if (query.data && !query.data.baseCurrency) {
    const canSetBase = can('settings.organization.manage');
    return (
      <>
        {header}
        <EmptyState
          icon={Coins}
          title={t('currencies.noBase')}
          description={t(canSetBase ? 'currencies.noBaseBody' : 'currencies.askAdmin')}
          actions={
            canSetBase ? (
              <Link href="/settings/organization" className={buttonClass('primary')}>
                {t('currencies.goToOrganization')}
              </Link>
            ) : null
          }
        />
      </>
    );
  }

  const columns: ColumnDef<Row>[] = [
    {
      accessorKey: 'currency',
      header: t('currencies.currency'),
      meta: { label: t('currencies.currency') },
      cell: ({ row: { original: c } }) => currencyName(c.currency, locale),
    },
    {
      id: 'latest',
      enableSorting: false,
      header: t('currencies.latest'),
      meta: { label: t('currencies.latest'), align: 'right' },
      cell: ({ row: { original: c } }) =>
        c.latest ? (
          rateText(c.latest.rateToBase)
        ) : (
          <Badge tone="warn">{t('currencies.noRate')}</Badge>
        ),
    },
    {
      id: 'date',
      accessorFn: (c) => c.latest?.date ?? '',
      header: t('currencies.latestDate'),
      meta: { label: t('currencies.latestDate') },
      cell: ({ row: { original: c } }) => (c.latest ? day(c.latest.date) : null),
    },
    {
      id: 'actions',
      header: t('common.actions'),
      enableSorting: false,
      meta: { actions: true },
      cell: ({ row: { original: c } }) => (
        <Menu
          trigger={
            <IconButton
              icon={Ellipsis}
              size="sm"
              label={t('common.moreActions', { name: c.currency })}
              tooltip={false}
            />
          }
        >
          <MenuItem icon={History} onSelect={() => setOpenRates(c.currency)}>
            {t('currencies.manageRates')}
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon={Ban} danger onSelect={() => setDisabling(c.currency)}>
            {t('currencies.disable')}
          </MenuItem>
        </Menu>
      ),
    },
  ];

  const base = query.data?.baseCurrency;
  return (
    <>
      {header}
      {base ? (
        <div className="mb-4">
          <Banner>{t('currencies.base', { currency: currencyName(base, locale) })}</Banner>
        </div>
      ) : (
        <Skeleton className="mb-4 h-9 w-full" />
      )}
      <DataTable
        caption={t('settings.currencies')}
        columns={columns}
        data={query.data?.currencies ?? []}
        getRowId={(c) => c.currency}
        loading={query.isPending}
        onRowClick={(c) => setOpenRates(c.currency)}
        empty={
          <EmptyState
            icon={Coins}
            title={t('currencies.empty')}
            description={t('currencies.emptyBody')}
            actions={
              <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>
                {t('currencies.add')}
              </Button>
            }
          />
        }
      />
      {query.data && can('settings.currencies.manage') ? (
        <>
          <CurrencyPolicyCard data={query.data} />
          <BaseCurrencyCard data={query.data} />
        </>
      ) : null}
      {adding && query.data ? (
        <AddCurrencyDialog
          current={query.data}
          onClose={() => setAdding(false)}
          onAdded={(currency) => {
            setAdding(false);
            setOpenRates(currency);
          }}
        />
      ) : null}
      {openRates && base ? (
        <RatesDrawer
          key={openRates}
          currency={openRates}
          base={base}
          onClose={() => setOpenRates(null)}
        />
      ) : null}
      <ConfirmDialog
        open={disabling !== null}
        onOpenChange={(open) => !open && setDisabling(null)}
        title={t('currencies.disableTitle', { currency: disabling ?? '' })}
        description={t('currencies.disableBody')}
        confirmLabel={t('currencies.disable')}
        danger
        loading={disable.isPending}
        onConfirm={() => disabling && disable.mutate(disabling)}
      />
    </>
  );
}

function AddCurrencyDialog({
  current,
  onClose,
  onAdded,
}: {
  current: Currencies;
  onClose: () => void;
  onAdded: (currency: string) => void;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const queryClient = useQueryClient();
  const { showError } = useErrors();
  const [currency, setCurrency] = useState<string | null>(null);
  const options = useMemo(() => {
    const used = new Set([current.baseCurrency, ...current.currencies.map((c) => c.currency)]);
    return currencyOptions(locale).filter((o) => !used.has(o.value));
  }, [current, locale]);
  const add = useMutation({
    mutationFn: (code: string) =>
      api<Currencies>('settings/currencies', { method: 'POST', body: { currency: code } }),
    onSuccess: (data, code) => {
      queryClient.setQueryData(KEY, data);
      toast({ title: t('currencies.added') });
      onAdded(code);
    },
    onError: showError,
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      size="sm"
      title={t('currencies.add')}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!currency}
            loading={add.isPending}
            onClick={() => currency && add.mutate(currency)}
          >
            {t('currencies.add')}
          </Button>
        </>
      }
    >
      <Field label={t('currencies.currency')} required>
        <Combobox options={options} value={currency} onChange={setCurrency} />
      </Field>
    </Dialog>
  );
}

function RatesDrawer({
  currency,
  base,
  onClose,
}: {
  currency: string;
  base: string;
  onClose: () => void;
}) {
  const t = useTranslations();
  const { me } = useSession();
  const day = useDay();
  const rateText = useRateText();
  const queryClient = useQueryClient();
  const { showError } = useErrors();
  // Hoy en la zona horaria del usuario, con formato AAAA-MM-DD.
  const [date, setDate] = useState(() =>
    new Intl.DateTimeFormat('en-CA', { timeZone: me.effective.timezone }).format(new Date()),
  );
  const [rate, setRate] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [deleting, setDeleting] = useState<ExchangeRateDto | null>(null);
  const ratesKey = [...KEY, currency, 'rates'];
  const rates = useQuery({
    queryKey: ratesKey,
    queryFn: () => api<{ items: ExchangeRateDto[] }>(`settings/currencies/${currency}/rates`),
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: KEY });
    void queryClient.invalidateQueries({ queryKey: ['settings', 'organization'] });
  };

  const parsed = UpsertRateSchema.safeParse({ date, rateToBase: rate.trim().replace(',', '.') });
  const invalid = (path: string) =>
    submitted && !parsed.success && parsed.error.issues.some((i) => i.path[0] === path);

  const save = useMutation({
    mutationFn: (body: object) =>
      api(`settings/currencies/${currency}/rates`, { method: 'PUT', body }),
    onSuccess: () => {
      toast({ title: t('currencies.rateSaved') });
      setRate('');
      setSubmitted(false);
      refresh();
    },
    onError: showError,
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      api(`settings/currencies/${currency}/rates/${id}`, { method: 'DELETE' }),
    onSuccess: refresh,
    onError: showError,
    onSettled: () => setDeleting(null),
  });

  return (
    <Drawer
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('currencies.rates', { currency })}
      dirty={rate !== ''}
    >
      <form
        noValidate
        className="grid grid-cols-2 gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          setSubmitted(true);
          if (parsed.success) save.mutate(parsed.data);
        }}
      >
        <Field
          label={t('currencies.latestDate')}
          required
          error={invalid('date') ? t('validation.invalid') : undefined}
        >
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field
          label={t('currencies.rate', { currency, base })}
          required
          error={invalid('rateToBase') ? t('validation.rate') : undefined}
        >
          <Input
            inputMode="decimal"
            autoComplete="off"
            className="text-right tabular-nums"
            value={rate}
            onChange={(e) => setRate(e.target.value)}
          />
        </Field>
        <p className="text-ink-3 col-span-2 text-xs">{t('currencies.rateHint')}</p>
        <Button type="submit" variant="primary" loading={save.isPending} className="col-span-2">
          {t('currencies.saveRate')}
        </Button>
      </form>
      <div className="border-line mt-5 border-t pt-4">
        {rates.error ? (
          <LoadError error={rates.error} retry={rates.refetch} />
        ) : rates.isPending ? (
          <Skeleton className="w-2/3" />
        ) : rates.data.items.length === 0 ? (
          <p className="text-ink-3 text-sm">{t('currencies.noRates')}</p>
        ) : (
          <ul>
            {rates.data.items.map((r) => (
              <li key={r.id} className="border-line flex h-9 items-center gap-3 border-b text-sm">
                <span className="flex-1">{day(r.date)}</span>
                <span className="tabular-nums">{rateText(r.rateToBase)}</span>
                <IconButton
                  icon={Trash2}
                  size="sm"
                  label={t('currencies.deleteRate', { date: day(r.date) })}
                  onClick={() => setDeleting(r)}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t('currencies.deleteRateTitle', { date: deleting ? day(deleting.date) : '' })}
        description={t('currencies.deleteRateBody')}
        confirmLabel={t('common.delete')}
        danger
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </Drawer>
  );
}
