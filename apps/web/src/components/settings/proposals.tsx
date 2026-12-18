'use client';

import type {
  ApprovalRuleDto,
  Branding,
  ProposalSettings,
  ProposalTemplateDto,
  TemplateBlock,
  TermsTemplateDto,
} from '@crm/contracts';
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  Field,
  IconButton,
  Input,
  PageHeader,
  Segmented,
  Select,
  Skeleton,
  Switch,
  Textarea,
  toast,
} from '@crm/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { MemberSelect } from '@/components/customers/pickers';
import { LoadError } from '@/components/load-error';
import { DocumentPreview } from '@/components/proposals/content';
import { api } from '@/lib/client-api';
import { knownNames } from '@/lib/customers';
import { useRoles } from '@/lib/queries';
import { useDebounced } from '@/lib/use-debounced';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { useLabel } from '@/lib/use-label';

const SECTIONS = ['numbering', 'templates', 'terms', 'approvals'] as const;
type Section = (typeof SECTIONS)[number];

/** Configuración de propuestas: numeración (D08), plantillas (DP10), condiciones y aprobaciones. */
export function ProposalSettingsPage() {
  const t = useTranslations('settings.proposalsPage');
  const [section, setSection] = useState<Section>('numbering');
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <div className="mb-4 overflow-x-auto">
        <Segmented
          label={t('title')}
          value={section}
          onChange={setSection}
          options={SECTIONS.map((s) => ({ value: s, label: t(`sections.${s}`) }))}
        />
      </div>
      {section === 'numbering' ? <Numbering /> : null}
      {section === 'templates' ? <Templates /> : null}
      {section === 'terms' ? <Terms /> : null}
      {section === 'approvals' ? <ApprovalRules /> : null}
    </>
  );
}

function Numbering() {
  const t = useTranslations('settings.proposalsPage');
  const ui = useTranslations('ui');
  const client = useQueryClient();
  const errors = useFormErrors();
  const settings = useQuery({
    queryKey: ['proposal-settings'],
    queryFn: () => api<ProposalSettings>('settings/proposals'),
  });
  const [draft, setDraft] = useState<Partial<ProposalSettings>>({});
  const save = useMutation({
    mutationFn: (s: ProposalSettings) =>
      api<ProposalSettings>('settings/proposals', {
        method: 'PATCH',
        body: {
          numberPrefix: draft.numberPrefix ?? s.numberPrefix,
          validityDays: draft.validityDays ?? s.validityDays,
          acceptMarksWon: draft.acceptMarksWon ?? s.acceptMarksWon,
          version: s.version,
        },
      }),
    onSuccess: (s) => {
      client.setQueryData(['proposal-settings'], s);
      setDraft({});
      toast({ title: t('saved') });
    },
    onError: errors.fromApi,
  });
  if (settings.error) return <LoadError error={settings.error} retry={settings.refetch} />;
  if (!settings.data) return <Skeleton className="h-32" />;
  const s = { ...settings.data, ...draft };
  return (
    <div className="flex max-w-120 flex-col gap-4">
      <Field
        label={t('numberPrefix')}
        hint={t('numberHint', { next: settings.data.nextNumber })}
        error={errors.errorOf('numberPrefix')}
      >
        <Input
          value={s.numberPrefix}
          maxLength={12}
          onChange={(e) => setDraft({ ...draft, numberPrefix: e.target.value.toUpperCase() })}
        />
      </Field>
      <Field label={t('validityDays')} error={errors.errorOf('validityDays')}>
        <Input
          type="number"
          min={1}
          max={365}
          className="w-28"
          value={s.validityDays}
          onChange={(e) => setDraft({ ...draft, validityDays: Number(e.target.value) })}
        />
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <Checkbox
          checked={s.acceptMarksWon}
          onCheckedChange={(v) => setDraft({ ...draft, acceptMarksWon: v === true })}
        />
        {t('acceptMarksWon')}
      </label>
      <div>
        <Button
          variant="primary"
          loading={save.isPending}
          disabled={Object.keys(draft).length === 0}
          onClick={() => save.mutate(settings.data)}
        >
          {ui('save')}
        </Button>
      </div>
    </div>
  );
}

// ── Plantillas ───────────────────────────────────────────────
const BLOCK_TYPES: TemplateBlock['type'][] = [
  'header',
  'intro',
  'lines',
  'totals',
  'terms',
  'notes',
  'signature',
  'text',
];

const useTemplates = () =>
  useQuery({
    queryKey: ['proposal-templates'],
    queryFn: () => api<{ items: ProposalTemplateDto[] }>('settings/proposals/templates'),
    select: (d) => d.items,
  });
const useTerms = () =>
  useQuery({
    queryKey: ['terms-templates'],
    queryFn: () => api<{ items: TermsTemplateDto[] }>('settings/proposals/terms'),
    select: (d) => d.items,
  });

function Templates() {
  const t = useTranslations('settings.proposalsPage');
  const templates = useTemplates();
  const [editing, setEditing] = useState<ProposalTemplateDto | 'new' | null>(null);
  if (templates.error) return <LoadError error={templates.error} retry={templates.refetch} />;
  if (!templates.data) return <Skeleton className="h-32" />;
  if (editing)
    return (
      <TemplateEditor
        template={editing === 'new' ? undefined : editing}
        onClose={() => setEditing(null)}
      />
    );
  return (
    <div className="flex flex-col gap-3">
      <p className="text-ink-2 max-w-180 text-sm">{t('templatesHint')}</p>
      <div>
        <Button icon={Plus} onClick={() => setEditing('new')}>
          {t('newTemplate')}
        </Button>
      </div>
      <ul className="divide-line flex flex-col divide-y">
        {templates.data.map((x) => (
          <li key={x.id} className="flex items-center justify-between gap-3 py-2">
            <span className="flex items-center gap-2">
              <span className="font-medium">{x.name}</span>
              {x.isDefault ? <Badge tone="accent">{t('default')}</Badge> : null}
              {x.archived ? <Badge>{t('archived')}</Badge> : null}
              <span className="text-ink-2 text-sm">{x.pageSize}</span>
            </span>
            <IconButton icon={Pencil} label={t('edit')} onClick={() => setEditing(x)} />
          </li>
        ))}
      </ul>
    </div>
  );
}

const DEFAULT_BLOCKS: TemplateBlock[] = [
  { type: 'header' },
  { type: 'intro' },
  { type: 'lines' },
  { type: 'totals' },
  { type: 'terms' },
  { type: 'notes' },
  { type: 'signature' },
];

/** Editor de bloques limitado, con la vista previa a la derecha (la misma que el PDF). */
function TemplateEditor({
  template,
  onClose,
}: {
  template?: ProposalTemplateDto;
  onClose: () => void;
}) {
  const t = useTranslations('settings.proposalsPage');
  const ui = useTranslations('ui');
  const client = useQueryClient();
  const errors = useFormErrors();
  const terms = useTerms().data ?? [];
  const [name, setName] = useState(template?.name ?? '');
  const [blocks, setBlocks] = useState<TemplateBlock[]>(template?.blocks ?? DEFAULT_BLOCKS);
  const [branding, setBranding] = useState<Branding>(
    template?.branding ?? { primaryColor: '#3D3DF5', accentColor: '#111827', font: 'sans' },
  );
  const [pageSize, setPageSize] = useState<'A4' | 'Letter'>(template?.pageSize ?? 'A4');
  const [termsId, setTermsId] = useState<string | null>(template?.defaultTermsTemplateId ?? null);
  const [makeDefault, setMakeDefault] = useState(false);
  const [locale, setLocale] = useState<'es' | 'en'>('es');
  const previewBody = useDebounced(JSON.stringify({ blocks, branding, pageSize, locale }), 400);
  const save = useMutation({
    mutationFn: (archived?: boolean) => {
      const body = {
        name: name.trim(),
        blocks,
        branding,
        pageSize,
        defaultTermsTemplateId: termsId,
        ...(makeDefault ? { isDefault: true as const } : {}),
      };
      return template
        ? api(`settings/proposals/templates/${template.id}`, {
            method: 'PATCH',
            body: {
              ...body,
              ...(archived === undefined ? {} : { archived }),
              version: template.version,
            },
          })
        : api('settings/proposals/templates', { method: 'POST', body });
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['proposal-templates'] });
      toast({ title: t('saved') });
      onClose();
    },
    onError: errors.fromApi,
  });
  const move = (i: number, delta: number) => {
    const next = [...blocks];
    const j = i + delta;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j] as TemplateBlock, next[i] as TemplateBlock];
    setBlocks(next);
  };
  const logo = (file: File | undefined) => {
    if (!file) return;
    if (file.size > 200 * 1024) {
      toast({ title: t('logoTooLarge'), tone: 'error' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setBranding({ ...branding, logoDataUrl: String(reader.result) });
    reader.readAsDataURL(file);
  };
  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
      <div className="flex flex-col gap-4">
        <Field label={t('templateName')} required error={errors.errorOf('name')}>
          <Input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
        </Field>
        <section className="flex flex-col gap-2">
          <h2 className="font-semibold">{t('blocks')}</h2>
          {errors.errorOf('blocks') ? (
            <span className="text-danger text-sm">{errors.errorOf('blocks')}</span>
          ) : null}
          <ol className="flex flex-col gap-2">
            {blocks.map((b, i) => (
              <li key={i} className="border-line flex flex-col gap-2 rounded-md border p-2">
                <span className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium">{t(`blockTypes.${b.type}`)}</span>
                  <span className="flex">
                    <IconButton icon={ArrowUp} label={t('moveUp')} onClick={() => move(i, -1)} />
                    <IconButton icon={ArrowDown} label={t('moveDown')} onClick={() => move(i, 1)} />
                    <IconButton
                      icon={Trash2}
                      label={t('removeBlock')}
                      onClick={() => setBlocks(blocks.filter((_, j) => j !== i))}
                    />
                  </span>
                </span>
                {b.type === 'text' ? (
                  <>
                    <Input
                      aria-label={t('blockTitle')}
                      placeholder={t('blockTitle')}
                      value={b.title?.es ?? ''}
                      maxLength={200}
                      onChange={(e) =>
                        setBlocks(
                          blocks.map((x, j) =>
                            j === i ? { ...x, title: { ...x.title, es: e.target.value } } : x,
                          ),
                        )
                      }
                    />
                    <Textarea
                      aria-label={t('blockBody')}
                      placeholder={t('blockBody')}
                      rows={3}
                      maxLength={5000}
                      value={b.body?.es ?? ''}
                      onChange={(e) =>
                        setBlocks(
                          blocks.map((x, j) =>
                            j === i ? { ...x, body: { ...x.body, es: e.target.value } } : x,
                          ),
                        )
                      }
                    />
                    <Input
                      aria-label={t('blockBodyEn')}
                      placeholder={t('blockBodyEn')}
                      value={b.body?.en ?? ''}
                      maxLength={5000}
                      onChange={(e) =>
                        setBlocks(
                          blocks.map((x, j) =>
                            j === i
                              ? {
                                  ...x,
                                  body: { es: x.body?.es ?? '', en: e.target.value || undefined },
                                }
                              : x,
                          ),
                        )
                      }
                    />
                  </>
                ) : null}
              </li>
            ))}
          </ol>
          <Select
            aria-label={t('addBlock')}
            className="w-auto"
            value=""
            onChange={(e) => {
              const type = e.target.value as TemplateBlock['type'];
              if (type)
                setBlocks([
                  ...blocks,
                  type === 'text' ? { type, title: { es: '' }, body: { es: '' } } : { type },
                ]);
            }}
          >
            <option value="">{t('addBlock')}</option>
            {BLOCK_TYPES.map((x) => (
              <option key={x} value={x}>
                {t(`blockTypes.${x}`)}
              </option>
            ))}
          </Select>
        </section>
        <section className="flex flex-col gap-3">
          <h2 className="font-semibold">{t('branding')}</h2>
          <p className="text-ink-2 text-sm">{t('brandingHint')}</p>
          <Field label={t('companyName')}>
            <Input
              value={branding.companyName ?? ''}
              maxLength={200}
              onChange={(e) => setBranding({ ...branding, companyName: e.target.value || null })}
            />
          </Field>
          <Field
            label={t('logo')}
            hint={t('logoHint')}
            error={errors.errorOf('branding.logoDataUrl')}
          >
            <span className="flex items-center gap-2">
              <input
                type="file"
                accept="image/png,image/jpeg,image/svg+xml"
                onChange={(e) => logo(e.target.files?.[0])}
                className="text-sm"
              />
              {branding.logoDataUrl ? (
                <Button
                  size="sm"
                  variant="tertiary"
                  onClick={() => setBranding({ ...branding, logoDataUrl: null })}
                >
                  {t('removeLogo')}
                </Button>
              ) : null}
            </span>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('primaryColor')}>
              <input
                type="color"
                value={branding.primaryColor}
                onChange={(e) =>
                  setBranding({ ...branding, primaryColor: e.target.value.toUpperCase() })
                }
                className="h-9 w-16"
              />
            </Field>
            <Field label={t('accentColor')}>
              <input
                type="color"
                value={branding.accentColor}
                onChange={(e) =>
                  setBranding({ ...branding, accentColor: e.target.value.toUpperCase() })
                }
                className="h-9 w-16"
              />
            </Field>
            <Field label={t('font')}>
              <Select
                value={branding.font}
                onChange={(e) =>
                  setBranding({ ...branding, font: e.target.value === 'serif' ? 'serif' : 'sans' })
                }
              >
                <option value="sans">{t('fonts.sans')}</option>
                <option value="serif">{t('fonts.serif')}</option>
              </Select>
            </Field>
            <Field label={t('pageSize')}>
              <Select
                value={pageSize}
                onChange={(e) => setPageSize(e.target.value === 'Letter' ? 'Letter' : 'A4')}
              >
                <option value="A4">{t('pageSizes.A4')}</option>
                <option value="Letter">{t('pageSizes.Letter')}</option>
              </Select>
            </Field>
          </div>
          <Field label={t('defaultTerms')}>
            <Select value={termsId ?? ''} onChange={(e) => setTermsId(e.target.value || null)}>
              <option value="">{t('noDefaultTerms')}</option>
              {terms
                .filter((x) => !x.archived || x.id === termsId)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
            </Select>
          </Field>
          {template?.isDefault ? null : (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={makeDefault} onCheckedChange={(v) => setMakeDefault(v === true)} />
              {t('makeDefault')}
            </label>
          )}
        </section>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined)}>
            {ui('save')}
          </Button>
          <Button onClick={onClose}>{ui('cancel')}</Button>
          {template && !template.isDefault ? (
            <Button variant="tertiary" onClick={() => save.mutate(!template.archived)}>
              {template.archived ? t('unarchive') : t('archive')}
            </Button>
          ) : null}
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold">{t('preview')}</h2>
          <Segmented
            label={t('previewLocale')}
            value={locale}
            onChange={setLocale}
            options={[
              { value: 'es', label: 'ES' },
              { value: 'en', label: 'EN' },
            ]}
          />
        </div>
        <DocumentPreview
          path="settings/proposals/templates/preview"
          body={JSON.parse(previewBody) as unknown}
          queryKey={['template', previewBody]}
          title={t('preview')}
        />
      </div>
    </div>
  );
}

// ── Condiciones comerciales ──────────────────────────────────
function Terms() {
  const t = useTranslations('settings.proposalsPage');
  const terms = useTerms();
  const [editing, setEditing] = useState<TermsTemplateDto | 'new' | null>(null);
  if (terms.error) return <LoadError error={terms.error} retry={terms.refetch} />;
  if (!terms.data) return <Skeleton className="h-32" />;
  return (
    <div className="flex flex-col gap-3">
      <div>
        <Button icon={Plus} onClick={() => setEditing('new')}>
          {t('newTerms')}
        </Button>
      </div>
      <ul className="divide-line flex flex-col divide-y">
        {terms.data.map((x) => (
          <li key={x.id} className="flex items-center justify-between gap-3 py-2">
            <span className="flex items-center gap-2">
              <span className="font-medium">{x.name}</span>
              {x.isDefault ? <Badge tone="accent">{t('default')}</Badge> : null}
              {x.archived ? <Badge>{t('archived')}</Badge> : null}
            </span>
            <IconButton icon={Pencil} label={t('edit')} onClick={() => setEditing(x)} />
          </li>
        ))}
      </ul>
      {editing ? (
        <TermsDialog
          terms={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}

function TermsDialog({ terms, onClose }: { terms?: TermsTemplateDto; onClose: () => void }) {
  const t = useTranslations('settings.proposalsPage');
  const ui = useTranslations('ui');
  const client = useQueryClient();
  const errors = useFormErrors();
  const [name, setName] = useState(terms?.name ?? '');
  const [es, setEs] = useState(terms?.body.es ?? '');
  const [en, setEn] = useState(terms?.body.en ?? '');
  const [makeDefault, setMakeDefault] = useState(false);
  const save = useMutation({
    mutationFn: (archived?: boolean) => {
      const body = {
        name: name.trim(),
        body: { es, ...(en.trim() ? { en } : {}) },
        ...(makeDefault ? { isDefault: true as const } : {}),
      };
      return terms
        ? api(`settings/proposals/terms/${terms.id}`, {
            method: 'PATCH',
            body: {
              ...body,
              ...(archived === undefined ? {} : { archived }),
              version: terms.version,
            },
          })
        : api('settings/proposals/terms', { method: 'POST', body });
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['terms-templates'] });
      onClose();
    },
    onError: errors.fromApi,
  });
  return (
    <Dialog
      open
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title={terms ? terms.name : t('newTerms')}
      footer={
        <>
          {terms && !terms.isDefault ? (
            <Button variant="tertiary" onClick={() => save.mutate(!terms.archived)}>
              {terms.archived ? t('unarchive') : t('archive')}
            </Button>
          ) : null}
          <Button onClick={onClose}>{ui('cancel')}</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined)}>
            {ui('save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('termsName')} required error={errors.errorOf('name')}>
          <Input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('termsBodyEs')} required error={errors.errorOf('body.es')}>
          <Textarea rows={8} value={es} maxLength={20000} onChange={(e) => setEs(e.target.value)} />
        </Field>
        <Field label={t('termsBodyEn')} error={errors.errorOf('body.en')}>
          <Textarea rows={6} value={en} maxLength={20000} onChange={(e) => setEn(e.target.value)} />
        </Field>
        {terms?.isDefault ? null : (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={makeDefault} onCheckedChange={(v) => setMakeDefault(v === true)} />
            {t('makeDefault')}
          </label>
        )}
      </div>
    </Dialog>
  );
}

// ── Reglas de aprobación ─────────────────────────────────────
function ApprovalRules() {
  const t = useTranslations('settings.proposalsPage');
  const format = useFormat();
  const client = useQueryClient();
  const { showError } = useErrors();
  const roles = useRoles();
  const label = useLabel();
  const rules = useQuery({
    queryKey: ['approval-rules'],
    queryFn: () => api<{ items: ApprovalRuleDto[] }>('settings/proposals/approval-rules'),
    select: (d) => d.items,
  });
  const [editing, setEditing] = useState<ApprovalRuleDto | 'new' | null>(null);
  const refresh = () => client.invalidateQueries({ queryKey: ['approval-rules'] });
  const reorder = useMutation({
    mutationFn: (ids: string[]) =>
      api('settings/proposals/approval-rules/reorder', { method: 'POST', body: { ids } }),
    onSettled: refresh,
    onError: showError,
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      api(`settings/proposals/approval-rules/${id}`, { method: 'DELETE' }),
    onSettled: refresh,
    onError: showError,
  });
  if (rules.error) return <LoadError error={rules.error} retry={rules.refetch} />;
  if (!rules.data) return <Skeleton className="h-32" />;
  const items = [...rules.data].sort((a, b) => a.sort - b.sort);
  const describe = (r: ApprovalRuleDto) => {
    const c = r.conditions;
    return [
      c.lineDiscountPctAbove
        ? t('conditions.lineDiscountPctAboveShort', {
            value: format.percent(Number(c.lineDiscountPctAbove)),
          })
        : null,
      c.globalDiscountPctAbove
        ? t('conditions.globalDiscountPctAboveShort', {
            value: format.percent(Number(c.globalDiscountPctAbove)),
          })
        : null,
      c.totalBaseAbove
        ? t('conditions.totalBaseAboveShort', { value: format.number(Number(c.totalBaseAbove)) })
        : null,
      c.hasCustomLines ? t('conditions.hasCustomLines') : null,
      c.discountAboveRuleMax ? t('conditions.discountAboveRuleMax') : null,
    ]
      .filter(Boolean)
      .join(' · ');
  };
  const approver = (r: ApprovalRuleDto) =>
    r.approverType === 'role'
      ? t('approverRole', {
          name: label(roles.data?.find((x) => x.id === r.approverRef)?.name ?? { es: '—' }),
        })
      : r.approverType === 'member'
        ? t('approverMember', { name: knownNames.get(r.approverRef ?? '') ?? '—' })
        : t(`approverTypes.${r.approverType}`);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-ink-2 max-w-180 text-sm">{t('rulesHint')}</p>
      <div>
        <Button icon={Plus} onClick={() => setEditing('new')}>
          {t('newRule')}
        </Button>
      </div>
      <ol className="divide-line flex flex-col divide-y">
        {items.map((r, i) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
            <span className="flex min-w-0 flex-col">
              <span className="flex items-center gap-2">
                <span className="text-ink-2 text-sm">{t('step', { step: i + 1 })}</span>
                <span className="font-medium">{r.name}</span>
                {r.isActive ? null : <Badge>{t('inactive')}</Badge>}
              </span>
              <span className="text-ink-2 text-sm">
                {describe(r)} → {approver(r)}
              </span>
            </span>
            <span className="flex">
              <IconButton
                icon={ArrowUp}
                label={t('moveUp')}
                disabled={i === 0}
                onClick={() => {
                  const ids = items.map((x) => x.id);
                  [ids[i - 1], ids[i]] = [ids[i] as string, ids[i - 1] as string];
                  reorder.mutate(ids);
                }}
              />
              <IconButton
                icon={ArrowDown}
                label={t('moveDown')}
                disabled={i === items.length - 1}
                onClick={() => {
                  const ids = items.map((x) => x.id);
                  [ids[i + 1], ids[i]] = [ids[i] as string, ids[i + 1] as string];
                  reorder.mutate(ids);
                }}
              />
              <IconButton icon={Pencil} label={t('edit')} onClick={() => setEditing(r)} />
              <IconButton
                icon={Trash2}
                label={t('deleteRule')}
                onClick={() => remove.mutate(r.id)}
              />
            </span>
          </li>
        ))}
      </ol>
      {editing ? (
        <RuleDialog
          rule={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}

function RuleDialog({ rule, onClose }: { rule?: ApprovalRuleDto; onClose: () => void }) {
  const t = useTranslations('settings.proposalsPage');
  const ui = useTranslations('ui');
  const label = useLabel();
  const client = useQueryClient();
  const errors = useFormErrors();
  const roles = useRoles();
  const c = rule?.conditions ?? {};
  const [name, setName] = useState(rule?.name ?? '');
  const [lineDiscount, setLineDiscount] = useState(
    c.lineDiscountPctAbove ? String(Number(c.lineDiscountPctAbove)) : '',
  );
  const [globalDiscount, setGlobalDiscount] = useState(
    c.globalDiscountPctAbove ? String(Number(c.globalDiscountPctAbove)) : '',
  );
  const [totalBase, setTotalBase] = useState(
    c.totalBaseAbove ? String(Number(c.totalBaseAbove)) : '',
  );
  const [custom, setCustom] = useState(c.hasCustomLines ?? false);
  const [aboveRule, setAboveRule] = useState(c.discountAboveRuleMax ?? false);
  const [approverType, setApproverType] = useState(rule?.approverType ?? 'owner_supervisor');
  const [approverRef, setApproverRef] = useState<string | null>(rule?.approverRef ?? null);
  const [isActive, setActive] = useState(rule?.isActive ?? true);
  const num = (v: string) => (v.trim() ? v.trim().replace(',', '.') : null);
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: name.trim(),
        conditions: {
          lineDiscountPctAbove: num(lineDiscount),
          globalDiscountPctAbove: num(globalDiscount),
          totalBaseAbove: num(totalBase),
          hasCustomLines: custom || null,
          discountAboveRuleMax: aboveRule || null,
        },
        approverType,
        approverRef: approverType === 'member' || approverType === 'role' ? approverRef : null,
        isActive,
      };
      return rule
        ? api(`settings/proposals/approval-rules/${rule.id}`, {
            method: 'PATCH',
            body: { ...body, version: rule.version },
          })
        : api('settings/proposals/approval-rules', { method: 'POST', body });
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['approval-rules'] });
      onClose();
    },
    onError: errors.fromApi,
  });
  return (
    <Dialog
      open
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title={rule ? rule.name : t('newRule')}
      footer={
        <>
          <Button onClick={onClose}>{ui('cancel')}</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            {ui('save')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label={t('ruleName')}
          required
          error={errors.errorOf('name')}
          className="sm:col-span-2"
        >
          <Input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
        </Field>
        <p className="text-ink-2 text-sm sm:col-span-2">{t('conditionsHint')}</p>
        {errors.errorOf('conditions') ? (
          <span className="text-danger text-sm sm:col-span-2">{t('conditionsRequired')}</span>
        ) : null}
        <Field
          label={t('conditions.lineDiscountPctAbove')}
          error={errors.errorOf('conditions.lineDiscountPctAbove')}
        >
          <Input
            inputMode="decimal"
            value={lineDiscount}
            onChange={(e) => setLineDiscount(e.target.value)}
          />
        </Field>
        <Field
          label={t('conditions.globalDiscountPctAbove')}
          error={errors.errorOf('conditions.globalDiscountPctAbove')}
        >
          <Input
            inputMode="decimal"
            value={globalDiscount}
            onChange={(e) => setGlobalDiscount(e.target.value)}
          />
        </Field>
        <Field
          label={t('conditions.totalBaseAbove')}
          hint={t('conditions.totalBaseHint')}
          error={errors.errorOf('conditions.totalBaseAbove')}
        >
          <Input
            inputMode="decimal"
            value={totalBase}
            onChange={(e) => setTotalBase(e.target.value)}
          />
        </Field>
        <div className="flex flex-col justify-end gap-2">
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={custom} onCheckedChange={(v) => setCustom(v === true)} />
            {t('conditions.hasCustomLines')}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={aboveRule} onCheckedChange={(v) => setAboveRule(v === true)} />
            {t('conditions.discountAboveRuleMax')}
          </label>
        </div>
        <Field label={t('approver')}>
          <Select
            value={approverType}
            onChange={(e) => {
              setApproverType(e.target.value as typeof approverType);
              setApproverRef(null);
            }}
          >
            {(['owner_supervisor', 'team_supervisor', 'role', 'member'] as const).map((x) => (
              <option key={x} value={x}>
                {t(`approverTypes.${x}`)}
              </option>
            ))}
          </Select>
        </Field>
        {approverType === 'member' ? (
          <Field label={t('approverTypes.member')} required error={errors.errorOf('approverRef')}>
            <MemberSelect value={approverRef} onChange={setApproverRef} />
          </Field>
        ) : approverType === 'role' ? (
          <Field label={t('approverTypes.role')} required error={errors.errorOf('approverRef')}>
            <Select
              value={approverRef ?? ''}
              onChange={(e) => setApproverRef(e.target.value || null)}
            >
              <option value="">—</option>
              {(roles.data ?? []).map((r) => (
                <option key={r.id} value={r.id}>
                  {label(r.name)}
                </option>
              ))}
            </Select>
          </Field>
        ) : (
          <span />
        )}
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={isActive} onCheckedChange={setActive} />
          {t('active')}
        </label>
      </div>
    </Dialog>
  );
}
