'use client';

import {
  CreateEmailTemplateSchema,
  TEMPLATE_VARIABLES,
  type CreateEmailTemplate,
  type EmailTemplateDto,
  type RenderedTemplate,
  type RichTextNode,
} from '@crm/contracts';
import {
  Badge,
  Banner,
  Button,
  Checkbox,
  ConfirmDialog,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  Input,
  Menu,
  MenuItem,
  RichText,
  RichTextEditor,
  Segmented,
  Select,
  toast,
  type ColumnDef,
  type RichTextDoc,
} from '@crm/ui';
import { Braces, FileText, Plus } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { CustomerSelect, TeamSelect } from '@/components/customers/pickers';
import { Member } from '@/components/customers/bits';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import {
  renderTemplate,
  useDeleteTemplate,
  useSaveTemplate,
  useTemplates,
} from '@/lib/communication';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { useCanSend } from './bits';

type Visibility = EmailTemplateDto['visibility'];

/** Plantillas personales y compartidas. */
export function TemplatesTab() {
  const t = useTranslations('communication.templates');
  const canSend = useCanSend();
  const list = useTemplates();
  const [editing, setEditing] = useState<EmailTemplateDto | 'new' | null>(null);
  const columns = useColumns(setEditing);
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-ink-2 text-sm">{t('description')}</p>
        {canSend ? (
          <Button icon={Plus} onClick={() => setEditing('new')}>
            {t('new')}
          </Button>
        ) : null}
      </div>
      {list.error && !list.data ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : (
        <DataTable<EmailTemplateDto>
          caption={t('title')}
          columns={columns}
          data={list.data ?? []}
          getRowId={(r) => r.id}
          loading={list.isPending}
          fill
          onRowClick={(r) => r.can.edit && setEditing(r)}
          empty={<EmptyState icon={FileText} title={t('empty')} description={t('emptyHint')} />}
        />
      )}
      {editing ? (
        <TemplateDialog
          template={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </>
  );
}

function useColumns(edit: (t: EmailTemplateDto) => void): ColumnDef<EmailTemplateDto>[] {
  const t = useTranslations('communication.templates');
  const format = useFormat();
  return useMemo(() => {
    const column = (
      id: string,
      cell: (r: EmailTemplateDto) => React.ReactNode,
      size: number,
    ): ColumnDef<EmailTemplateDto> => ({
      id,
      header: t(`columns.${id}`),
      meta: { label: t(`columns.${id}`) },
      cell: ({ row }) => cell(row.original),
      size,
    });
    return [
      column('name', (r) => <span className="font-medium">{r.name}</span>, 240),
      column('subject', (r) => <span className="truncate">{r.subject}</span>, 280),
      column('category', (r) => r.category ?? '—', 140),
      column(
        'visibility',
        (r) => (
          <Badge tone={r.visibility === 'private' ? 'neutral' : 'accent'}>
            {r.visibility === 'team' && r.team ? r.team.name : t(`visibility.${r.visibility}`)}
          </Badge>
        ),
        140,
      ),
      column('owner', (r) => <Member member={r.owner} />, 170),
      column('updatedAt', (r) => format.date(r.updatedAt), 130),
      column(
        'actions',
        (r) =>
          r.can.edit ? (
            <Button
              size="sm"
              variant="tertiary"
              onClick={(e) => {
                e.stopPropagation();
                edit(r);
              }}
            >
              {t('edit')}
            </Button>
          ) : null,
        100,
      ),
    ];
  }, [t, format, edit]);
}

const EMPTY: RichTextNode = { type: 'doc', content: [{ type: 'paragraph' }] };

function TemplateDialog({
  template,
  onClose,
}: {
  template: EmailTemplateDto | null;
  onClose: () => void;
}) {
  const t = useTranslations('communication.templates');
  const ui = useTranslations('ui');
  const locale = useLocale();
  const { can } = useSession();
  const { showError } = useErrors();
  const errors = useFormErrors();
  const save = useSaveTemplate();
  const remove = useDeleteTemplate();
  const shared = can('settings.communication.manage');
  const [name, setName] = useState(template?.name ?? '');
  const [category, setCategory] = useState(template?.category ?? '');
  const [lang, setLang] = useState<'es' | 'en'>(
    (template?.locale ?? locale) === 'en' ? 'en' : 'es',
  );
  const [visibility, setVisibility] = useState<Visibility>(template?.visibility ?? 'private');
  const [teamId, setTeamId] = useState<string | null>(template?.team?.id ?? null);
  const [subject, setSubject] = useState(template?.subject ?? '');
  const [body, setBody] = useState<RichTextNode>(template?.body ?? EMPTY);
  // E13: versión en el otro idioma; se usa según el idioma del contacto o del cliente.
  const other = lang === 'es' ? 'en' : 'es';
  const [variants, setVariants] = useState<
    Partial<Record<'es' | 'en', { subject: string; body: RichTextNode }>>
  >(
    (template?.variants ?? {}) as Partial<
      Record<'es' | 'en', { subject: string; body: RichTextNode }>
    >,
  );
  const variant = variants[other];
  const setVariant = (v: { subject: string; body: RichTextNode } | null) => {
    setVariants((all) => {
      const next = { ...all };
      if (v) next[other] = v;
      else delete next[other];
      return next;
    });
    setDirty(true);
  };
  const [dirty, setDirty] = useState(false);
  const [mode, setMode] = useState<'edit' | 'preview'>('edit');
  const [deleting, setDeleting] = useState(false);

  const submit = () => {
    const input = {
      name,
      category: category.trim() || null,
      locale: lang,
      subject,
      body,
      visibility,
      teamId: visibility === 'team' ? teamId : null,
      variants: variants[other] ? { [other]: variants[other] } : {},
    };
    if (!errors.check(CreateEmailTemplateSchema, input)) return;
    save.mutate(template ? { id: template.id, ...input, version: template.version } : input, {
      onSuccess: () => {
        toast({ title: t('saved') });
        onClose();
      },
      onError: errors.fromApi,
    });
  };

  return (
    <Dialog
      open
      size="lg"
      dirty={dirty}
      onOpenChange={(o) => !o && onClose()}
      title={template ? t('editTitle') : t('newTitle')}
      footer={
        <>
          {template?.can.delete ? (
            <Button variant="tertiary" className="mr-auto" onClick={() => setDeleting(true)}>
              {ui('delete')}
            </Button>
          ) : null}
          <Button variant="tertiary" onClick={onClose}>
            {ui('cancel')}
          </Button>
          <Button variant="primary" loading={save.isPending} onClick={submit}>
            {ui('save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('fields.name')} required error={errors.errorOf('name')}>
            <Input
              value={name}
              maxLength={120}
              onChange={(e) => {
                setName(e.target.value);
                setDirty(true);
              }}
            />
          </Field>
          <Field label={t('fields.category')} error={errors.errorOf('category')}>
            <Input
              value={category}
              maxLength={60}
              onChange={(e) => {
                setCategory(e.target.value);
                setDirty(true);
              }}
            />
          </Field>
          <Field label={t('fields.locale')}>
            <Select value={lang} onChange={(e) => setLang(e.target.value as 'es' | 'en')}>
              <option value="es">{t('locales.es')}</option>
              <option value="en">{t('locales.en')}</option>
            </Select>
          </Field>
          <Field
            label={t('fields.visibility')}
            hint={shared ? undefined : t('visibilityHint')}
            error={errors.errorOf('visibility')}
          >
            <Select
              value={visibility}
              disabled={!shared}
              onChange={(e) => setVisibility(e.target.value as Visibility)}
            >
              {(['private', 'team', 'org'] as const).map((v) => (
                <option key={v} value={v}>
                  {t(`visibility.${v}`)}
                </option>
              ))}
            </Select>
          </Field>
          {visibility === 'team' ? (
            <Field label={t('fields.team')} required error={errors.errorOf('teamId')}>
              <TeamSelect value={teamId} onChange={setTeamId} />
            </Field>
          ) : null}
        </div>
        <div className="flex items-center justify-between gap-3">
          <Segmented
            label={t('mode')}
            value={mode}
            onChange={setMode}
            options={[
              { value: 'edit', label: t('modeEdit') },
              { value: 'preview', label: t('modePreview') },
            ]}
          />
          <VariablesMenu />
        </div>
        {mode === 'edit' ? (
          <>
            <Field label={t('fields.subject')} required error={errors.errorOf('subject')}>
              <Input
                value={subject}
                maxLength={300}
                onChange={(e) => {
                  setSubject(e.target.value);
                  setDirty(true);
                }}
              />
            </Field>
            <div className="flex flex-col gap-1">
              <span className="text-sm font-medium">{t('fields.body')}</span>
              <RichTextEditor
                label={t('fields.body')}
                initial={body as RichTextDoc}
                onChange={(doc) => {
                  setBody(doc as RichTextNode);
                  setDirty(true);
                }}
              />
              <p className="text-ink-2 text-xs">{t('variablesHint')}</p>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={Boolean(variant)}
                onCheckedChange={(on) =>
                  setVariant(on === true ? { subject: subject, body: EMPTY } : null)
                }
              />
              {t('variant.include', { language: t(`locales.${other}`) })}
            </label>
            {variant ? (
              <div className="border-line flex flex-col gap-3 border-l-2 pl-3">
                <p className="text-ink-2 text-xs">{t('variant.hint')}</p>
                <Field
                  label={t('variant.subject', { language: t(`locales.${other}`) })}
                  required
                  error={errors.errorOf(`variants.${other}.subject`)}
                >
                  <Input
                    value={variant.subject}
                    maxLength={300}
                    onChange={(e) => setVariant({ ...variant, subject: e.target.value })}
                  />
                </Field>
                <div className="flex flex-col gap-1">
                  <span className="text-sm font-medium">
                    {t('variant.body', { language: t(`locales.${other}`) })}
                  </span>
                  <RichTextEditor
                    key={other}
                    label={t('variant.body', { language: t(`locales.${other}`) })}
                    initial={variant.body as RichTextDoc}
                    onChange={(doc) => setVariant({ ...variant, body: doc as RichTextNode })}
                  />
                </div>
              </div>
            ) : null}
          </>
        ) : (
          <Preview subject={subject} body={body} />
        )}
      </div>
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t('deleteTitle')}
        description={t('deleteBody')}
        confirmLabel={ui('delete')}
        danger
        loading={remove.isPending}
        onConfirm={() =>
          template &&
          remove.mutate(template.id, {
            onSuccess: () => {
              toast({ title: t('deleted') });
              onClose();
            },
            onError: showError,
          })
        }
      />
    </Dialog>
  );
}

/** Variables del catálogo: se copian para pegarlas en el asunto o el cuerpo. */
function VariablesMenu() {
  const t = useTranslations('communication.templates');
  return (
    <Menu
      trigger={
        <Button size="sm" variant="tertiary" icon={Braces}>
          {t('variables')}
        </Button>
      }
    >
      {TEMPLATE_VARIABLES.map((v) => (
        <MenuItem
          key={v}
          onSelect={() =>
            void navigator.clipboard
              .writeText(`{{${v}}}`)
              .then(() => toast({ title: t('copied', { variable: `{{${v}}}` }) }))
          }
        >
          <span className="flex w-full items-center justify-between gap-4">
            <span>{t(`variable.${v.replace('.', '_')}`)}</span>
            <code className="text-ink-3 text-xs">{`{{${v}}}`}</code>
          </span>
        </MenuItem>
      ))}
    </Menu>
  );
}

/** Vista previa con los datos de una persona y, si se elige, una empresa. */
function Preview({ subject, body }: { subject: string; body: RichTextNode }) {
  const t = useTranslations('communication.templates');
  const { showError } = useErrors();
  const [personId, setPersonId] = useState<string | null>(null);
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [result, setResult] = useState<RenderedTemplate | null>(null);
  const [loading, setLoading] = useState(false);
  const run = () => {
    setLoading(true);
    renderTemplate({
      subject,
      body: body as CreateEmailTemplate['body'],
      context: {
        ...(personId ? { personId } : {}),
        ...(companyId ? { customerId: companyId } : {}),
      },
    })
      .then(setResult, showError)
      .finally(() => setLoading(false));
  };
  return (
    <div className="flex flex-col gap-3">
      <div className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
        <Field label={t('previewPerson')}>
          <CustomerSelect kind="person" value={personId} onChange={setPersonId} clearable />
        </Field>
        <Field label={t('previewCompany')}>
          <CustomerSelect kind="company" value={companyId} onChange={setCompanyId} clearable />
        </Field>
        <Button loading={loading} onClick={run}>
          {t('previewRun')}
        </Button>
      </div>
      {result ? (
        <div className="border-line flex flex-col gap-2 rounded-md border p-3">
          {result.unknown.length > 0 ? (
            <Banner tone="danger">{t('unknown', { list: result.unknown.join(', ') })}</Banner>
          ) : null}
          {result.missing.length > 0 ? (
            <Banner tone="warn">{t('missing', { list: result.missing.join(', ') })}</Banner>
          ) : null}
          <p className="font-medium">{result.subject}</p>
          <RichText doc={result.body} />
        </div>
      ) : (
        <p className="text-ink-2 text-sm">{t('previewHint')}</p>
      )}
    </div>
  );
}
