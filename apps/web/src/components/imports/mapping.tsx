'use client';

import {
  IMPORT_MATCH_KEYS,
  type ConfigureImport,
  type ImportDto,
  type ImportField,
  type ImportMapping,
  type ImportMatchKey,
  type ImportStrategy,
  type ImportTemplateDto,
} from '@crm/contracts';
import {
  Banner,
  Button,
  Card,
  Checkbox,
  Dialog,
  Field,
  IconButton,
  Input,
  Select,
  Skeleton,
  toast,
} from '@crm/ui';
import { normalizeText } from '@crm/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Save, Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';
import { importKey, suggestFields, useImportFields, useImportTemplates } from '@/lib/imports';
import { useErrors } from '@/lib/use-errors';

/** Pasos 2 y 3: columnas, formatos y registros que ya existen. */
export function MappingStep({ job }: { job: ImportDto }) {
  const fields = useImportFields(job.entity);
  if (fields.error) return <LoadError error={fields.error} retry={fields.refetch} />;
  if (!fields.data) return <Skeleton className="h-40" />;
  // Al cambiar de hoja cambian las columnas: se empieza de nuevo.
  return <MappingForm key={`${job.sheet}:${job.headers.length}`} job={job} fields={fields.data} />;
}

function MappingForm({ job, fields }: { job: ImportDto; fields: ImportField[] }) {
  const t = useTranslations('exchange.import');
  const locale = useLocale();
  const client = useQueryClient();
  const { showError } = useErrors();
  const [mapping, setMapping] = useState<ImportMapping>(
    () =>
      job.mapping ?? {
        fields: suggestFields(job.headers, fields),
        dateFormat: 'dmy',
        decimal: locale === 'en' ? '.' : ',',
      },
  );
  const keys = IMPORT_MATCH_KEYS[job.entity];
  const usable = (k: ImportMatchKey, m = mapping) =>
    Boolean(m.fields[k] ?? (k === 'domain' ? m.fields.website : undefined));
  const [matchBy, setMatchBy] = useState<ImportMatchKey | null>(
    () => job.matchBy ?? (job.mapping ? null : (keys.find((k) => usable(k)) ?? null)),
  );
  const [strategy, setStrategy] = useState<ImportStrategy>(job.strategy);
  const [skipEmpty, setSkipEmpty] = useState(job.skipEmpty);
  const [values, setValues] = useState<ImportField | null>(null);
  const [busy, setBusy] = useState(false);

  const byHeader = new Map(Object.entries(mapping.fields).map(([key, m]) => [m.header, key]));
  const used = new Set(Object.keys(mapping.fields));
  const key = matchBy && usable(matchBy) ? matchBy : null;

  const assign = (header: string, field: string) =>
    setMapping((m) => {
      const next = Object.fromEntries(
        Object.entries(m.fields).filter(([k, v]) => v.header !== header && k !== field),
      );
      if (field) next[field] = { header };
      return { ...m, fields: next };
    });

  const missing =
    strategy === 'update'
      ? []
      : fields.filter((f) => f.required && !mapping.fields[f.key]).map((f) => f.label);
  const needsName =
    strategy !== 'update' &&
    ((job.entity === 'people' && !used.has('fullName') && !used.has('firstName')) ||
      (job.entity === 'leads' &&
        !['fullName', 'firstName', 'lastName', 'companyName'].some((k) => used.has(k))));
  if (needsName) missing.push(t('nameFields'));

  const submit = async () => {
    setBusy(true);
    try {
      const body: ConfigureImport = { mapping, matchBy: key, strategy, skipEmpty };
      client.setQueryData(
        importKey(job.id),
        await api<ImportDto>(`imports/${job.id}/mapping`, { method: 'PUT', body }),
      );
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
    }
  };
  const changeSheet = async (sheet: number) => {
    try {
      client.setQueryData(
        importKey(job.id),
        await api<ImportDto>(`imports/${job.id}/sheet`, { method: 'PUT', body: { sheet } }),
      );
    } catch (error) {
      showError(error);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {job.sheets.length > 1 ? (
        <Field label={t('sheet')} className="max-w-sm">
          <Select value={job.sheet} onChange={(e) => void changeSheet(Number(e.target.value))}>
            {job.sheets.map((s, i) => (
              <option key={i} value={i}>
                {t('sheetOption', { name: s.name, count: s.rows })}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {job.headers.length === 0 ? (
        <Banner tone="warn">{t('noRows')}</Banner>
      ) : (
        <>
          <Card
            title={t('mappingTitle')}
            description={t('mappingHint')}
            action={<Templates job={job} mapping={mapping} onApply={setMapping} />}
          >
            <div className="overflow-x-auto">
              <table className="w-full min-w-xl text-sm">
                <thead className="text-ink-3 text-left text-xs">
                  <tr>
                    <th className="py-2 pr-3 font-medium">{t('column')}</th>
                    <th className="py-2 pr-3 font-medium">{t('example')}</th>
                    <th className="w-80 py-2 font-medium">{t('field')}</th>
                  </tr>
                </thead>
                <tbody className="divide-line divide-y">
                  {job.headers.map((header, i) => {
                    const fieldKey = byHeader.get(header) ?? '';
                    const field = fields.find((f) => f.key === fieldKey);
                    const examples = job.sample.flatMap((row) => row[i] ?? []).slice(0, 3);
                    return (
                      <tr key={header}>
                        <th scope="row" className="py-2 pr-3 text-left font-medium">
                          {header}
                        </th>
                        <td className="text-ink-3 max-w-60 truncate py-2 pr-3">
                          {examples.map(String).join(' · ')}
                        </td>
                        <td className="py-2">
                          <span className="flex gap-2">
                            <Select
                              aria-label={t('field')}
                              value={fieldKey}
                              onChange={(e) => assign(header, e.target.value)}
                            >
                              <option value="">{t('skipColumn')}</option>
                              {fields.map((f) => (
                                <option
                                  key={f.key}
                                  value={f.key}
                                  disabled={used.has(f.key) && f.key !== fieldKey}
                                >
                                  {f.label}
                                  {f.required ? ' *' : ''}
                                </option>
                              ))}
                            </Select>
                            {field && (field.kind === 'option' || field.kind === 'options') ? (
                              <Button variant="tertiary" onClick={() => setValues(field)}>
                                {t('matchValues')}
                              </Button>
                            ) : null}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="mt-4 grid max-w-xl gap-4 sm:grid-cols-2">
              <Field label={t('dateFormat')}>
                <Select
                  value={mapping.dateFormat}
                  onChange={(e) =>
                    setMapping({
                      ...mapping,
                      dateFormat: e.target.value as ImportMapping['dateFormat'],
                    })
                  }
                >
                  {(['dmy', 'mdy', 'ymd'] as const).map((f) => (
                    <option key={f} value={f}>
                      {t(`dateFormats.${f}`)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('decimal')}>
                <Select
                  value={mapping.decimal}
                  onChange={(e) =>
                    setMapping({ ...mapping, decimal: e.target.value as ImportMapping['decimal'] })
                  }
                >
                  <option value=",">{t('decimals.comma')}</option>
                  <option value=".">{t('decimals.point')}</option>
                </Select>
              </Field>
            </div>
          </Card>

          <Card title={t('duplicatesTitle')}>
            <div className="grid max-w-xl gap-4 sm:grid-cols-2">
              <Field label={t('matchBy')}>
                <Select
                  value={key ?? ''}
                  onChange={(e) => {
                    const next = (e.target.value || null) as ImportMatchKey | null;
                    setMatchBy(next);
                    if (!next) setStrategy('create');
                  }}
                >
                  <option value="">{t('noMatch')}</option>
                  {keys.map((k) => (
                    <option key={k} value={k} disabled={!usable(k)}>
                      {t(`matchKeys.${k}`)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('strategy')}>
                <Select
                  value={strategy}
                  onChange={(e) => setStrategy(e.target.value as ImportStrategy)}
                >
                  {(['create', 'update', 'both'] as const).map((s) => (
                    <option key={s} value={s} disabled={!key && s !== 'create'}>
                      {t(`strategies.${s}`)}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            {strategy !== 'create' ? (
              <label className="mt-4 flex items-center gap-2 text-sm">
                <Checkbox checked={skipEmpty} onCheckedChange={(on) => setSkipEmpty(on === true)} />
                {t('skipEmpty')}
              </label>
            ) : null}
          </Card>

          {missing.length > 0 ? (
            <Banner tone="warn">{t('missingFields', { fields: missing.join(', ') })}</Banner>
          ) : null}
          <div>
            <Button
              variant="primary"
              loading={busy}
              disabled={missing.length > 0 || (strategy !== 'create' && !key)}
              onClick={() => void submit()}
            >
              {t('validate')}
            </Button>
          </div>
        </>
      )}
      {values ? (
        <ValuesDialog
          job={job}
          field={values}
          mapping={mapping}
          onClose={() => setValues(null)}
          onChange={(map) =>
            setMapping((m) => {
              const current = m.fields[values.key];
              if (!current) return m;
              return {
                ...m,
                fields: { ...m.fields, [values.key]: { header: current.header, values: map } },
              };
            })
          }
        />
      ) : null}
    </div>
  );
}

/** Equivalencias entre los textos del archivo y las opciones de una lista. */
function ValuesDialog({
  job,
  field,
  mapping,
  onChange,
  onClose,
}: {
  job: ImportDto;
  field: ImportField;
  mapping: ImportMapping;
  onChange: (values: Record<string, string>) => void;
  onClose: () => void;
}) {
  const t = useTranslations('exchange.import');
  const common = useTranslations('common');
  const current = mapping.fields[field.key];
  const header = current?.header ?? '';
  const found = useQuery({
    queryKey: ['imports', 'values', job.id, job.sheet, header],
    queryFn: () =>
      api<{ items: string[] }>(`imports/${job.id}/values?header=${encodeURIComponent(header)}`),
  });
  const chosen = current?.values ?? {};
  const items =
    field.kind === 'options'
      ? [
          ...new Set(
            (found.data?.items ?? []).flatMap((v) => v.split(/[,;|]/).map((p) => p.trim())),
          ),
        ].filter(Boolean)
      : (found.data?.items ?? []);
  const automatic = (v: string) =>
    field.options.find((o) => normalizeText(o.label) === normalizeText(v))?.label;
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('matchValuesTitle', { column: header })}
      description={t('matchValuesHint')}
      footer={<Button onClick={onClose}>{common('close')}</Button>}
    >
      {found.error ? (
        <LoadError error={found.error} retry={found.refetch} />
      ) : found.isPending ? (
        <Skeleton className="h-24" />
      ) : (
        <ul className="flex max-h-96 flex-col gap-2 overflow-y-auto text-sm">
          {items.map((v) => {
            const match = automatic(v);
            return (
              <li key={v} className="grid grid-cols-2 items-center gap-3">
                <span className="truncate">{v}</span>
                <Select
                  aria-label={v}
                  value={chosen[v] ?? ''}
                  onChange={(e) => {
                    const { [v]: _old, ...rest } = chosen;
                    onChange(e.target.value ? { ...rest, [v]: e.target.value } : rest);
                  }}
                >
                  <option value="">{match ? `${t('automatic')}: ${match}` : '—'}</option>
                  {field.options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </Select>
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}

function Templates({
  job,
  mapping,
  onApply,
}: {
  job: ImportDto;
  mapping: ImportMapping;
  onApply: (mapping: ImportMapping) => void;
}) {
  const t = useTranslations('exchange.import');
  const common = useTranslations('common');
  const client = useQueryClient();
  const { showError } = useErrors();
  const templates = useImportTemplates(job.entity);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const items = templates.data ?? [];
  const refresh = () =>
    client.invalidateQueries({ queryKey: ['imports', 'templates', job.entity] });
  // Sólo los vínculos cuyas columnas existen en este archivo.
  const apply = (template: ImportTemplateDto) =>
    onApply({
      ...template.mapping,
      fields: Object.fromEntries(
        Object.entries(template.mapping.fields).filter(([, m]) => job.headers.includes(m.header)),
      ),
    });
  const save = async () => {
    try {
      await api('imports/templates', {
        method: 'PUT',
        body: { entity: job.entity, name: name.trim(), mapping },
      });
      await refresh();
      toast({ title: t('templateSaved') });
      setName('');
      setOpen(false);
    } catch (error) {
      showError(error);
    }
  };
  const remove = async (id: string) => {
    try {
      await api(`imports/templates/${id}`, { method: 'DELETE' });
      await refresh();
    } catch (error) {
      showError(error);
    }
  };
  return (
    <span className="flex flex-wrap gap-2">
      {items.length > 0 ? (
        <Select
          aria-label={t('applyTemplate')}
          value=""
          onChange={(e) => {
            const template = items.find((i) => i.id === e.target.value);
            if (template) apply(template);
          }}
        >
          <option value="">{t('applyTemplate')}</option>
          {items.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name}
            </option>
          ))}
        </Select>
      ) : null}
      <Button icon={Save} onClick={() => setOpen(true)}>
        {t('saveTemplate')}
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={t('saveTemplate')}
        footer={
          <>
            <Button onClick={() => setOpen(false)}>{common('cancel')}</Button>
            <Button variant="primary" disabled={!name.trim()} onClick={() => void save()}>
              {common('save')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <Field label={t('templateName')} required>
            <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </Field>
          {items.length > 0 ? (
            <section>
              <h3 className="mb-1 text-sm font-medium">{t('templates')}</h3>
              <ul className="divide-line divide-y text-sm">
                {items.map((i) => (
                  <li key={i.id} className="flex items-center justify-between py-1">
                    {i.name}
                    <IconButton
                      icon={Trash2}
                      label={`${t('deleteTemplate')}: ${i.name}`}
                      onClick={() => void remove(i.id)}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </Dialog>
    </span>
  );
}
