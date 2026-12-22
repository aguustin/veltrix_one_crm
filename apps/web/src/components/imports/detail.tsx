'use client';

import type { ImportDto, ImportRowDto, ImportRowPage, ImportRowStatus } from '@crm/contracts';
import {
  Badge,
  Banner,
  Breadcrumbs,
  Button,
  buttonClass,
  Card,
  cn,
  ConfirmDialog,
  Dialog,
  Field,
  Input,
  PageHeader,
  Select,
  Skeleton,
} from '@crm/ui';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Undo2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { MemberSelect } from '@/components/customers/pickers';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { useLookups } from '@/lib/customers';
import { IMPORT_LIST, importKey, useImport, WORKING } from '@/lib/imports';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';
import { Progress, Steps, type Step } from './bits';
import { MappingStep } from './mapping';

const COUNT_KEYS = {
  ready: ['total', 'create', 'update', 'skipped', 'invalid'],
  done: ['created', 'updated', 'skipped', 'invalid', 'failed', 'reverted'],
} as const;

const stepOf = (job: ImportDto): Step =>
  job.status === 'mapping' || job.status === 'analyzing' || job.status === 'uploading'
    ? 'mapping'
    : job.status === 'validating' || job.status === 'ready'
      ? 'review'
      : 'result';

/** Asistente y resultado de una importación (docs/ux-ui.md §7.19). */
export function ImportDetail({ id }: { id: string }) {
  const t = useTranslations('exchange.import');
  const query = useImport(id);
  if (query.error && !query.data) return <LoadError error={query.error} retry={query.refetch} />;
  if (!query.data) return <Skeleton className="h-60" />;
  const job = query.data;
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        breadcrumbs={
          <Breadcrumbs
            label={t('title')}
            items={[
              <Link key="list" href="/settings/imports">
                {t('title')}
              </Link>,
              t(`entities.${job.entity}`),
            ]}
          />
        }
        title={job.filename}
      />
      <Steps current={stepOf(job)} />
      <Body job={job} />
    </div>
  );
}

function Body({ job }: { job: ImportDto }) {
  const t = useTranslations('exchange.import');
  if (WORKING.has(job.status)) return <Working job={job} />;
  if (job.status === 'mapping') return <MappingStep job={job} />;
  if (job.status === 'ready') return <Review job={job} />;
  if (job.status === 'uploading') return <Progress label={t('statuses.uploading')} />;
  return <Result job={job} />;
}

/** Acción sobre la importación: guarda la respuesta como estado actual. */
function useImportAction(job: ImportDto) {
  const client = useQueryClient();
  const { showError } = useErrors();
  const [busy, setBusy] = useState(false);
  const act = async (path: string, body?: unknown): Promise<boolean> => {
    setBusy(true);
    try {
      const next = await api<ImportDto>(`imports/${job.id}/${path}`, { method: 'POST', body });
      client.setQueryData(importKey(job.id), next);
      void client.invalidateQueries({ queryKey: ['imports', 'rows', job.id] });
      void client.invalidateQueries({ queryKey: ['imports', 'list'] });
      return true;
    } catch (error) {
      showError(error);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { act, busy };
}

function Working({ job }: { job: ImportDto }) {
  const t = useTranslations('exchange.import');
  const { act, busy } = useImportAction(job);
  const [confirm, setConfirm] = useState(false);
  const { counts } = job;
  // En ejecución: lo resuelto sobre lo que se iba a guardar. Al deshacer, lo ya revisado no se sabe.
  const done = counts.created + counts.updated + counts.failed;
  const total = done + counts.create + counts.update;
  const running = job.status === 'running' && total > 0;
  return (
    <div className="flex max-w-xl flex-col gap-4">
      <Progress
        label={t(`progress.${job.status}`)}
        {...(running ? { value: done / total, detail: t('progress.done', { done, total }) } : {})}
      />
      <p className="text-ink-3 text-sm">
        {job.status === 'running' || job.status === 'reverting' ? t('progress.hint') : null}
      </p>
      {job.status === 'running' ? (
        <div>
          <Button onClick={() => setConfirm(true)}>{t('stop')}</Button>
        </div>
      ) : null}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t('stopTitle')}
        description={t('stopBody')}
        confirmLabel={t('stop')}
        loading={busy}
        onConfirm={() => void act('cancel').then(() => setConfirm(false))}
      />
    </div>
  );
}

function Counts({ job, keys }: { job: ImportDto; keys: readonly (keyof ImportDto['counts'])[] }) {
  const t = useTranslations('exchange.import');
  const format = useFormat();
  return (
    <dl className="flex flex-wrap gap-x-8 gap-y-3">
      {keys
        .filter((k) => job.counts[k] > 0 || k === 'total' || k === 'created' || k === 'create')
        .map((k) => (
          <div key={k} className="flex flex-col-reverse">
            <dt className="text-ink-3 text-xs">{t(`counts.${k}`)}</dt>
            <dd className="text-lg font-semibold tabular-nums">{format.number(job.counts[k])}</dd>
          </div>
        ))}
    </dl>
  );
}

// ── Pasos 4 y 5 ────────────────────────────────────────────────
function Review({ job }: { job: ImportDto }) {
  const t = useTranslations('exchange.import');
  const { can } = useSession();
  const router = useRouter();
  const format = useFormat();
  const lookups = useLookups();
  const { act, busy } = useImportAction(job);
  const [back, setBack] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [teamId, setTeamId] = useState('');
  const [tag, setTag] = useState(() =>
    t('tagDefault', { date: format.date(new Date().toISOString()) }),
  );
  const resource = job.entity === 'companies' || job.entity === 'people' ? 'customers' : job.entity;
  const toSave = job.counts.create + job.counts.update;
  if (back) return <MappingStep job={job} />;
  return (
    <div className="flex flex-col gap-5">
      <Card title={t('reviewTitle')} description={t('reviewHint')}>
        <Counts job={job} keys={COUNT_KEYS.ready} />
        <div className="mt-4">
          <Rows
            key={job.id}
            job={job}
            statuses={['create', 'update', 'invalid', 'skipped']}
            initial={job.counts.invalid > 0 ? 'invalid' : ''}
          />
        </div>
      </Card>
      {job.counts.create > 0 || job.entity !== 'activities' ? (
        <Card title={t('optionsTitle')}>
          <div className="grid gap-4 md:grid-cols-3">
            {can(`${resource}.assign`) ? (
              <Field label={t('defaultOwner')} hint={t('defaultOwnerHint')}>
                <MemberSelect value={ownerId} onChange={setOwnerId} clearable />
              </Field>
            ) : null}
            {job.entity === 'activities' ? null : (
              <>
                <Field label={t('defaultTeam')}>
                  <Select value={teamId} onChange={(e) => setTeamId(e.target.value)}>
                    <option value="">{t('noTeam')}</option>
                    {(lookups.data?.teams ?? [])
                      .filter((x) => x.isActive)
                      .map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.name}
                        </option>
                      ))}
                  </Select>
                </Field>
                <Field label={t('tag')} hint={t('tagHint')}>
                  <Input value={tag} maxLength={60} onChange={(e) => setTag(e.target.value)} />
                </Field>
              </>
            )}
          </div>
        </Card>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          loading={busy}
          disabled={toSave === 0}
          onClick={() =>
            void act('run', {
              ...(ownerId ? { ownerId } : {}),
              teamId: teamId || null,
              tag: tag.trim() || null,
            })
          }
        >
          {t('run', { count: toSave })}
        </Button>
        <Button onClick={() => setBack(true)}>{t('back')}</Button>
        <ErrorReport job={job} />
        <Button variant="tertiary" onClick={() => setDiscard(true)}>
          {t('discard')}
        </Button>
      </div>
      <ConfirmDialog
        open={discard}
        onOpenChange={setDiscard}
        title={t('discardTitle')}
        description={t('discardBody')}
        confirmLabel={t('discard')}
        loading={busy}
        onConfirm={() => void act('cancel').then((ok) => ok && router.push('/settings/imports'))}
      />
    </div>
  );
}

const ROW_TONE: Partial<Record<ImportRowStatus, 'ok' | 'danger' | 'accent' | 'warn'>> = {
  create: 'ok',
  created: 'ok',
  update: 'accent',
  updated: 'accent',
  invalid: 'danger',
  failed: 'danger',
  skipped: 'warn',
};

function Rows({
  job,
  statuses,
  initial,
}: {
  job: ImportDto;
  statuses: ImportRowStatus[];
  initial: ImportRowStatus | '';
}) {
  const t = useTranslations('exchange.import');
  const reason = useReason();
  const [status, setStatus] = useState<ImportRowStatus | ''>(initial);
  const [fixing, setFixing] = useState<ImportRowDto | null>(null);
  const rows = useInfiniteQuery({
    queryKey: ['imports', 'rows', job.id, status, job.status],
    queryFn: ({ pageParam }) =>
      api<ImportRowPage>(
        `imports/${job.id}/rows?limit=50&after=${pageParam}${status ? `&status=${status}` : ''}`,
      ),
    initialPageParam: 0,
    getNextPageParam: (last) => last.next,
  });
  const items = rows.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div className="flex flex-col gap-3">
      <Field label={t('status')} className="max-w-56">
        <Select value={status} onChange={(e) => setStatus(e.target.value as ImportRowStatus | '')}>
          <option value="">{t('allRows')}</option>
          {statuses.map((s) => (
            <option key={s} value={s}>
              {t('sheetOption', { name: t(`rowStatuses.${s}`), count: job.counts[s] })}
            </option>
          ))}
        </Select>
      </Field>
      {rows.error ? (
        <LoadError error={rows.error} retry={rows.refetch} />
      ) : rows.isPending ? (
        <Skeleton className="h-40" />
      ) : items.length === 0 ? (
        <p className="text-ink-3 text-sm">{t('noRowsWithStatus')}</p>
      ) : (
        <div
          role="region"
          aria-label={t('reviewTitle')}
          tabIndex={0}
          className="border-line max-h-[28rem] overflow-auto rounded-md border"
        >
          <table className="w-full text-sm">
            <thead className="bg-surface text-ink-3 sticky top-0 text-left text-xs">
              <tr>
                <th className="px-3 py-2 font-medium">{t('rowNumber')}</th>
                <th className="px-3 py-2 font-medium">{t('status')}</th>
                {job.headers.map((h) => (
                  <th key={h} className="px-3 py-2 font-medium whitespace-nowrap">
                    {h}
                  </th>
                ))}
                {job.status === 'ready' ? <th className="px-3 py-2" /> : null}
              </tr>
            </thead>
            <tbody className="divide-line divide-y">
              {items.map((r) => {
                const general = r.errors.filter((e) => !e.header);
                return (
                  <tr key={r.id} className="align-top">
                    <td className="text-ink-3 px-3 py-2 tabular-nums">{r.rowNumber}</td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <Badge tone={ROW_TONE[r.status] ?? 'neutral'}>
                        {t(`rowStatuses.${r.status}`)}
                      </Badge>
                      {general.map((e) => (
                        <span key={e.code} className="text-danger block text-xs">
                          {reason(e.code)}
                        </span>
                      ))}
                    </td>
                    {job.headers.map((h, i) => {
                      const error = r.errors.find((e) => e.header === h);
                      return (
                        <td
                          key={h}
                          className={cn('max-w-56 px-3 py-2', error && 'bg-danger-subtle')}
                        >
                          <span className="block truncate">{String(r.values[i] ?? '')}</span>
                          {error ? (
                            <span className="text-danger block text-xs">{reason(error.code)}</span>
                          ) : null}
                        </td>
                      );
                    })}
                    {job.status === 'ready' ? (
                      <td className="px-3 py-1">
                        {r.status === 'invalid' ? (
                          <Button size="sm" onClick={() => setFixing(r)}>
                            {t('fix')}
                          </Button>
                        ) : null}
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {rows.hasNextPage ? (
        <div>
          <Button loading={rows.isFetchingNextPage} onClick={() => void rows.fetchNextPage()}>
            {t('more')}
          </Button>
        </div>
      ) : null}
      {fixing ? <FixDialog job={job} row={fixing} onClose={() => setFixing(null)} /> : null}
    </div>
  );
}

/** Corrige los valores con error de una fila. Si quedan errores, sigue abierta. */
function FixDialog({
  job,
  row: first,
  onClose,
}: {
  job: ImportDto;
  row: ImportRowDto;
  onClose: () => void;
}) {
  const t = useTranslations('exchange.import');
  const common = useTranslations('common');
  const reason = useReason();
  const client = useQueryClient();
  const { showError } = useErrors();
  const [row, setRow] = useState(first);
  const [busy, setBusy] = useState(false);
  const mapped = new Set(Object.values(job.mapping?.fields ?? {}).map((f) => f.header));
  const headers = job.headers.filter((h) => mapped.has(h));
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(headers.map((h) => [h, String(first.values[job.headers.indexOf(h)] ?? '')])),
  );
  const save = async () => {
    setBusy(true);
    try {
      const changed = Object.fromEntries(
        headers
          .filter((h) => values[h] !== String(row.values[job.headers.indexOf(h)] ?? ''))
          .map((h) => [h, values[h] as string]),
      );
      const next = await api<ImportRowDto>(`imports/${job.id}/rows/${row.id}`, {
        method: 'PATCH',
        body: { values: changed },
      });
      await Promise.all([
        client.invalidateQueries({ queryKey: ['imports', 'rows', job.id] }),
        client.invalidateQueries({ queryKey: importKey(job.id) }),
      ]);
      if (next.status === 'invalid') setRow(next);
      else onClose();
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('fixTitle', { row: row.rowNumber })}
      footer={
        <>
          <Button onClick={onClose}>{common('cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            {common('save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {headers.map((h) => {
          const error = row.errors.find((e) => e.header === h);
          return (
            <Field key={h} label={h} {...(error ? { error: reason(error.code) } : {})}>
              <Input
                value={values[h] ?? ''}
                onChange={(e) => setValues({ ...values, [h]: e.target.value })}
              />
            </Field>
          );
        })}
      </div>
    </Dialog>
  );
}

// ── Resultado ──────────────────────────────────────────────────
function Result({ job }: { job: ImportDto }) {
  const t = useTranslations('exchange.import');
  const format = useFormat();
  const reason = useReason();
  const { act, busy } = useImportAction(job);
  const [confirm, setConfirm] = useState(false);
  const { status } = job;
  const title =
    status === 'failed' || status === 'cancelled' || status === 'reverted' ? status : 'completed';
  const filters = job.tagId
    ? `?filters=${encodeURIComponent(
        JSON.stringify([{ field: 'tagId', op: 'in', value: [job.tagId] }]),
      )}`
    : '';
  return (
    <div className="flex flex-col gap-5">
      <Card title={t(`result.${title}`)}>
        <div className="flex flex-col gap-4">
          {job.error ? <Banner tone="danger">{reason(job.error)}</Banner> : null}
          {job.startedAt ? <Counts job={job} keys={COUNT_KEYS.done} /> : null}
          {status === 'reverted' && job.counts.created > 0 ? (
            <Banner tone="info">{t('kept', { count: job.counts.created })}</Banner>
          ) : null}
          <p className="text-ink-3 text-sm">
            {t('by')} {job.createdBy.name} · {format.dateTime(job.createdAt)}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {job.counts.created + job.counts.updated > 0 ? (
              <Link
                href={`${IMPORT_LIST[job.entity]}${filters}`}
                className={buttonClass('primary')}
              >
                {t('viewRecords')}
              </Link>
            ) : null}
            <ErrorReport job={job} />
            {job.canUndo ? (
              <>
                <Button icon={Undo2} onClick={() => setConfirm(true)}>
                  {t('undo')}
                </Button>
                {job.undoUntil ? (
                  <span className="text-ink-3 text-sm">
                    {t('undoUntil', { date: format.date(job.undoUntil) })}
                  </span>
                ) : null}
              </>
            ) : null}
          </div>
        </div>
      </Card>
      {job.hasRows && job.startedAt ? (
        <Rows
          job={job}
          statuses={['created', 'updated', 'skipped', 'invalid', 'failed', 'reverted']}
          initial={job.counts.failed > 0 ? 'failed' : job.counts.invalid > 0 ? 'invalid' : ''}
        />
      ) : job.startedAt ? (
        <p className="text-ink-3 text-sm">{t('rowsPurged')}</p>
      ) : null}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t('undoTitle')}
        description={t('undoBody')}
        confirmLabel={t('undo')}
        danger
        loading={busy}
        onConfirm={() => void act('undo').then(() => setConfirm(false))}
      />
    </div>
  );
}

function ErrorReport({ job }: { job: ImportDto }) {
  const t = useTranslations('exchange.import');
  const locale = useLocale() === 'en' ? 'en' : 'es';
  const { showError } = useErrors();
  const [busy, setBusy] = useState(false);
  const { invalid, skipped, failed } = job.counts;
  const kept = job.status === 'reverted' ? job.counts.created : 0;
  if (!job.hasRows || invalid + skipped + failed + kept === 0) return null;
  const download = async () => {
    setBusy(true);
    try {
      const { url } = await api<{ url: string }>(`imports/${job.id}/error-report`, {
        method: 'POST',
        body: { locale },
      });
      window.location.assign(url);
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button icon={Download} loading={busy} onClick={() => void download()}>
      {t('downloadErrors')}
    </Button>
  );
}

/** Motivos propios de la importación y, si no hay, los de los formularios. */
function useReason() {
  const t = useTranslations();
  return (code: string): string => {
    const key = [`exchange.import.errors.${code}`, `validation.${code}`].find((k) => t.has(k));
    return t(key ?? 'validation.invalid');
  };
}
