'use client';

import type {
  CreateExport,
  ExportColumn,
  ExportEntity,
  ExportJobDto,
  PermissionKey,
} from '@crm/contracts';
import { Banner, Button, buttonClass, Checkbox, Dialog, Field, Select, Skeleton } from '@crm/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api, ApiError } from '@/lib/client-api';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';

const PERMISSION: Record<ExportEntity, PermissionKey> = {
  customers: 'customers.export',
  leads: 'leads.export',
  opportunities: 'opportunities.export',
  proposals: 'proposals.export',
  activities: 'activities.export',
  products: 'catalog.export',
  audit: 'audit.view',
};
const RUNNING = new Set(['queued', 'running']);

/** Exporta el listado con sus filtros actuales (docs/ux-ui.md §7.19). Sin permiso, no aparece. */
export function ExportButton(props: {
  entity: ExportEntity;
  query: unknown;
  /** Columnas visibles en el listado, para proponerlas. */
  visible?: string[];
}) {
  const t = useTranslations('exchange');
  const { can } = useSession();
  const [open, setOpen] = useState(false);
  if (!can(PERMISSION[props.entity])) return null;
  return (
    <>
      <Button icon={Download} onClick={() => setOpen(true)}>
        {t('export')}
      </Button>
      {open ? <ExportDialog {...props} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function ExportDialog({
  entity,
  query,
  visible,
  onClose,
}: {
  entity: ExportEntity;
  query: unknown;
  visible?: string[];
  onClose: () => void;
}) {
  const t = useTranslations('exchange');
  const common = useTranslations('common');
  const locale = useLocale() === 'en' ? 'en' : 'es';
  const { showError } = useErrors();
  const client = useQueryClient();
  const [format, setFormat] = useState<'xlsx' | 'csv'>('xlsx');
  const [chosen, setChosen] = useState<Set<string> | null>(null);
  const [tooLarge, setTooLarge] = useState(false);
  const [busy, setBusy] = useState(false);
  const columns = useQuery({
    queryKey: ['exports', 'columns', entity, locale],
    queryFn: () =>
      api<{ items: ExportColumn[] }>(`exports/columns?entity=${entity}&locale=${locale}`),
  });
  const jobs = useQuery({
    queryKey: ['exports', 'mine'],
    queryFn: () => api<{ items: ExportJobDto[] }>('exports'),
    refetchInterval: (q) => (q.state.data?.items.some((j) => RUNNING.has(j.status)) ? 3000 : false),
  });
  const all = columns.data?.items ?? [];
  const known = new Set(all.map((c) => c.key));
  const shown = (visible ?? []).filter((k) => known.has(k));
  const selected = chosen ?? new Set(shown.length > 0 ? shown : known);

  const run = async () => {
    setBusy(true);
    setTooLarge(false);
    try {
      const body = {
        entity,
        query,
        columns: all.filter((c) => selected.has(c.key)).map((c) => c.key),
        format,
        locale,
      } as CreateExport;
      const job = await api<ExportJobDto>('exports', { method: 'POST', body });
      await client.invalidateQueries({ queryKey: ['exports', 'mine'] });
      if (job.downloadUrl) window.location.assign(job.downloadUrl);
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.problem?.fieldErrors?.some((f) => f.code === 'too_large')
      )
        setTooLarge(true);
      else showError(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('exportTitle', { entity: t(`entities.${entity}`) })}
      description={t('exportHint')}
      footer={
        <>
          <Button onClick={onClose}>{common('close')}</Button>
          <Button
            variant="primary"
            icon={Download}
            loading={busy}
            disabled={selected.size === 0 || all.length === 0}
            onClick={() => void run()}
          >
            {t('export')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {tooLarge ? <Banner tone="warn">{t('tooLarge')}</Banner> : null}
        <Field label={t('format')}>
          <Select value={format} onChange={(e) => setFormat(e.target.value as 'xlsx' | 'csv')}>
            <option value="xlsx">{t('formats.xlsx')}</option>
            <option value="csv">{t('formats.csv')}</option>
          </Select>
        </Field>
        {columns.error ? (
          <LoadError error={columns.error} retry={columns.refetch} />
        ) : columns.isPending ? (
          <Skeleton className="w-2/3" />
        ) : (
          <fieldset>
            <legend className="mb-2 flex w-full items-center justify-between text-sm font-medium">
              {t('columnsTitle')}
              <span className="flex gap-1">
                <Button variant="tertiary" onClick={() => setChosen(new Set(known))}>
                  {t('all')}
                </Button>
                {shown.length > 0 ? (
                  <Button variant="tertiary" onClick={() => setChosen(new Set(shown))}>
                    {t('onlyVisible')}
                  </Button>
                ) : null}
              </span>
            </legend>
            <div className="grid max-h-56 grid-cols-2 gap-2 overflow-y-auto">
              {all.map((c) => (
                <label key={c.key} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={selected.has(c.key)}
                    onCheckedChange={(on) => {
                      const next = new Set(selected);
                      if (on === true) next.add(c.key);
                      else next.delete(c.key);
                      setChosen(next);
                    }}
                  />
                  {c.label}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <RecentExports items={jobs.data?.items ?? []} />
      </div>
    </Dialog>
  );
}

function RecentExports({ items }: { items: ExportJobDto[] }) {
  const t = useTranslations('exchange');
  const format = useFormat();
  if (items.length === 0) return null;
  return (
    <section>
      <h3 className="mb-1 text-sm font-medium">{t('recent')}</h3>
      <ul className="divide-line divide-y text-sm">
        {items.map((j) => (
          <li key={j.id} className="flex items-center justify-between gap-3 py-2">
            <span className="min-w-0">
              <span className="block truncate">{j.filename ?? t(`entities.${j.entity}`)}</span>
              <span className="text-ink-3 text-xs">
                {format.dateTime(j.createdAt)}
                {j.rowCount === null ? null : ` · ${t('rows', { count: j.rowCount })}`}
              </span>
            </span>
            {j.downloadUrl ? (
              <a href={j.downloadUrl} className={buttonClass()}>
                {t('download')}
              </a>
            ) : (
              <span className="text-ink-3">
                {j.error && t.has(`errors.${j.error}`)
                  ? t(`errors.${j.error}`)
                  : t(`statuses.${j.status}`)}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
