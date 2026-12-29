'use client';

import type { CommunicationSettings, RichTextNode } from '@crm/contracts';
import {
  Banner,
  Button,
  Card,
  Field,
  IconButton,
  Input,
  PageHeader,
  RichTextEditor,
  Skeleton,
  Switch,
  toast,
  type RichTextDoc,
} from '@crm/ui';
import { Copy } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import {
  useCommunicationSettings,
  useMyMail,
  useSaveCommunicationSettings,
  useSaveMyMail,
} from '@/lib/communication';
import { useFormErrors } from '@/lib/use-form-errors';
import { WhatsAppSettingsSection } from './whatsapp';

/** Comunicación de la organización: remitente (D29) y seguimiento de aperturas y clics (D15). */
export function CommunicationSettingsPage() {
  const t = useTranslations('settings.communicationPage');
  const settings = useCommunicationSettings();
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      {settings.error ? (
        <LoadError error={settings.error} retry={settings.refetch} />
      ) : !settings.data ? (
        <Skeleton className="h-48" />
      ) : (
        <OrgForm key={settings.data.version} settings={settings.data} />
      )}
      <div className="mt-8">
        <WhatsAppSettingsSection />
      </div>
    </>
  );
}

function OrgForm({ settings }: { settings: CommunicationSettings }) {
  const t = useTranslations('settings.communicationPage');
  const ui = useTranslations('ui');
  const errors = useFormErrors();
  const [tracking, setTracking] = useState(settings.trackingEnabled);
  const save = useSaveCommunicationSettings();
  return (
    <div className="flex max-w-160 flex-col gap-6">
      <section className="flex flex-col gap-3">
        <h2 className="font-semibold">{t('senderSection')}</h2>
        <Field label={t('sender')} hint={t('senderHint')}>
          <Input readOnly value={settings.senderAddress} className="max-w-90" />
        </Field>
        <p className="text-ink-2 text-sm">{t('domainPending')}</p>
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="font-semibold">{t('trackingSection')}</h2>
        <label className="flex items-center gap-3 text-sm">
          <Switch checked={tracking} onCheckedChange={setTracking} />
          {t('tracking')}
        </label>
        <Banner tone="warn">{t('trackingNotice')}</Banner>
      </section>
      <div>
        <Button
          variant="primary"
          loading={save.isPending}
          onClick={() =>
            save.mutate(
              { trackingEnabled: tracking, version: settings.version },
              { onSuccess: () => toast({ title: t('saved') }), onError: errors.fromApi },
            )
          }
        >
          {ui('save')}
        </Button>
      </div>
    </div>
  );
}

/** Firma y dirección BCC personales. Se muestra en Preferencias a quien usa Comunicación. */
export function MyMailCard() {
  const { can, hasFeature } = useSession();
  const enabled = can('communication.view') && hasFeature('crm.communication');
  const mine = useMyMail(enabled);
  if (!enabled) return null;
  return (
    <Card className="mt-4 max-w-160">
      {mine.error ? (
        <LoadError error={mine.error} retry={mine.refetch} />
      ) : !mine.data ? (
        <Skeleton className="h-32" />
      ) : (
        <MyMailForm signature={mine.data.signature} bcc={mine.data.bccAddress} />
      )}
    </Card>
  );
}

function MyMailForm({ signature, bcc }: { signature: RichTextNode | null; bcc: string }) {
  const t = useTranslations('settings.myMail');
  const ui = useTranslations('ui');
  const errors = useFormErrors();
  const [doc, setDoc] = useState<RichTextNode | null>(signature);
  const save = useSaveMyMail();
  return (
    <div className="flex flex-col gap-5">
      <h2 className="font-semibold">{t('title')}</h2>
      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium">{t('signature')}</span>
        <RichTextEditor
          label={t('signature')}
          {...(signature ? { initial: signature as RichTextDoc } : {})}
          onChange={(d, empty) => setDoc(empty ? null : (d as RichTextNode))}
        />
        <p className="text-ink-2 text-xs">{t('signatureHint')}</p>
      </div>
      <div>
        <Button
          loading={save.isPending}
          onClick={() =>
            save.mutate(
              { signature: doc },
              { onSuccess: () => toast({ title: t('saved') }), onError: errors.fromApi },
            )
          }
        >
          {ui('save')}
        </Button>
      </div>
      <Field label={t('bcc')} hint={t('bccHint')}>
        <div className="flex max-w-120 items-center gap-2">
          <Input readOnly value={bcc} onFocus={(e) => e.currentTarget.select()} />
          <IconButton
            icon={Copy}
            label={t('copy')}
            onClick={() =>
              void navigator.clipboard.writeText(bcc).then(() => toast({ title: t('copied') }))
            }
          />
        </div>
      </Field>
    </div>
  );
}
