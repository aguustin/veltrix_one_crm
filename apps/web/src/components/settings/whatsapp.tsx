'use client';

import { CreateWhatsAppNumberSchema, type WhatsAppNumberDto } from '@crm/contracts';
import { Badge, Button, Dialog, Field, IconButton, Input, Skeleton, Switch, toast } from '@crm/ui';
import { Copy, Pencil, Plus, RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';
import { useFormErrors } from '@/lib/use-form-errors';
import {
  useSaveWhatsAppNumber,
  useSyncWhatsAppTemplates,
  useWhatsAppSettings,
} from '@/lib/whatsapp';

/**
 * Configuración → Comunicación → WhatsApp (E16, D35): números de la organización. La cuenta, la
 * verificación del negocio y la aprobación de plantillas se hacen en Meta.
 */
export function WhatsAppSettingsSection() {
  const t = useTranslations('settings.whatsapp');
  const { hasFeature } = useSession();
  const enabled = hasFeature('crm.integrations.whatsapp');
  const settings = useWhatsAppSettings(enabled);
  const [editing, setEditing] = useState<WhatsAppNumberDto | 'new' | null>(null);
  if (!enabled) {
    return (
      <section className="flex max-w-160 flex-col gap-3">
        <h2 className="font-semibold">{t('title')}</h2>
        <p className="text-ink-2 text-sm">{t('notInPlan')}</p>
      </section>
    );
  }
  const data = settings.data;
  return (
    <section className="flex max-w-160 flex-col gap-3">
      <div className="flex items-center gap-3">
        <h2 className="flex-1 font-semibold">{t('title')}</h2>
        {data ? (
          <Button icon={Plus} onClick={() => setEditing('new')}>
            {t('add')}
          </Button>
        ) : null}
      </div>
      <p className="text-ink-2 text-sm">{t('description')}</p>
      {settings.error ? (
        <LoadError error={settings.error} retry={settings.refetch} />
      ) : !data ? (
        <Skeleton className="h-24" />
      ) : (
        <>
          <Field label={t('webhookUrl')} hint={t('webhookHint')}>
            <div className="flex items-center gap-2">
              <Input readOnly value={data.webhookUrl} className="flex-1" />
              <IconButton
                icon={Copy}
                label={t('copy')}
                onClick={() =>
                  void navigator.clipboard
                    .writeText(data.webhookUrl)
                    .then(() => toast({ title: t('copied') }))
                }
              />
            </div>
          </Field>
          {data.numbers.length === 0 ? (
            <p className="text-ink-2 text-sm">{t('empty')}</p>
          ) : (
            <ul className="divide-line border-line divide-y rounded-md border">
              {data.numbers.map((n) => (
                <NumberRow key={n.id} number={n} onEdit={() => setEditing(n)} />
              ))}
            </ul>
          )}
        </>
      )}
      {editing ? (
        <NumberDialog
          number={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </section>
  );
}

function NumberRow({ number: n, onEdit }: { number: WhatsAppNumberDto; onEdit: () => void }) {
  const t = useTranslations('settings.whatsapp');
  const format = useFormat();
  const { showError } = useErrors();
  const sync = useSyncWhatsAppTemplates();
  return (
    <li className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 font-medium">
          <span className="truncate">{n.name}</span>
          {n.status === 'disabled' ? <Badge tone="warn">{t('disabled')}</Badge> : null}
        </p>
        <p className="text-ink-2 text-xs">
          {n.displayPhone} ·{' '}
          {n.templatesSyncedAt
            ? t('templates', {
                count: n.templateCount,
                when: format.dateTime(n.templatesSyncedAt),
              })
            : t('templatesNever')}
        </p>
      </div>
      <Button
        size="sm"
        variant="tertiary"
        icon={RefreshCw}
        loading={sync.isPending}
        onClick={() =>
          sync.mutate(n.id, {
            onSuccess: (r) => toast({ title: t('synced', { count: r.count }) }),
            onError: showError,
          })
        }
      >
        {t('sync')}
      </Button>
      <IconButton icon={Pencil} label={t('edit')} onClick={onEdit} />
    </li>
  );
}

function NumberDialog({
  number,
  onClose,
}: {
  number: WhatsAppNumberDto | null;
  onClose: () => void;
}) {
  const t = useTranslations('settings.whatsapp');
  const ui = useTranslations('ui');
  const errors = useFormErrors();
  const save = useSaveWhatsAppNumber();
  const [name, setName] = useState(number?.name ?? '');
  const [phoneNumberId, setPhoneNumberId] = useState(number?.phoneNumberId ?? '');
  const [wabaId, setWabaId] = useState(number?.wabaId ?? '');
  const [accessToken, setAccessToken] = useState('');
  const [active, setActive] = useState(number ? number.status === 'active' : true);
  const done = () => {
    toast({ title: t('saved') });
    onClose();
  };
  const submit = () => {
    if (number) {
      save.mutate(
        {
          id: number.id,
          name: name.trim(),
          status: active ? 'active' : 'disabled',
          ...(accessToken.trim() ? { accessToken: accessToken.trim() } : {}),
          version: number.version,
        },
        { onSuccess: done, onError: errors.fromApi },
      );
      return;
    }
    const input = errors.check(CreateWhatsAppNumberSchema, {
      name: name.trim(),
      phoneNumberId: phoneNumberId.trim(),
      wabaId: wabaId.trim(),
      accessToken: accessToken.trim(),
    });
    if (input) save.mutate(input, { onSuccess: done, onError: errors.fromApi });
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={number ? t('editTitle') : t('addTitle')}
      description={number ? undefined : t('addHint')}
      footer={
        <>
          <Button variant="tertiary" onClick={onClose}>
            {ui('cancel')}
          </Button>
          <Button variant="primary" loading={save.isPending} onClick={submit}>
            {ui('save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t('name')} required error={errors.errorOf('name')}>
          <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('phoneNumberId')} required error={errors.errorOf('phoneNumberId')}>
          <Input
            value={phoneNumberId}
            readOnly={Boolean(number)}
            onChange={(e) => setPhoneNumberId(e.target.value)}
          />
        </Field>
        <Field label={t('wabaId')} required error={errors.errorOf('wabaId')}>
          <Input
            value={wabaId}
            readOnly={Boolean(number)}
            onChange={(e) => setWabaId(e.target.value)}
          />
        </Field>
        <Field
          label={t('accessToken')}
          required={!number}
          hint={number ? t('accessTokenKeep') : t('accessTokenHint')}
          error={errors.errorOf('accessToken')}
        >
          <Input
            type="password"
            autoComplete="off"
            value={accessToken}
            onChange={(e) => setAccessToken(e.target.value)}
          />
        </Field>
        {number ? (
          <label className="flex items-center gap-3 text-sm">
            <Switch checked={active} onCheckedChange={setActive} />
            {t('active')}
          </label>
        ) : null}
      </div>
    </Dialog>
  );
}
