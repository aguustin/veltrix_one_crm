'use client';

import type { EmailStatus } from '@crm/contracts';
import { Badge, type Tone } from '@crm/ui';
import { useTranslations } from 'next-intl';
import { useSession } from '@/components/session';

const STATUS_TONE: Record<EmailStatus, Tone> = {
  scheduled: 'accent',
  queued: 'neutral',
  sent: 'ok',
  bounced: 'danger',
  failed: 'danger',
  received: 'neutral',
};

export function EmailStatusBadge({ status }: { status: EmailStatus }) {
  const t = useTranslations('communication.status');
  return <Badge tone={STATUS_TONE[status]}>{t(status)}</Badge>;
}

/** Enviar correos: permiso y módulo del plan. */
export function useCanSend(): boolean {
  const { can, hasFeature } = useSession();
  return can('communication.send') && hasFeature('crm.communication');
}

/** "Re: asunto", sin repetir el prefijo. */
export const replySubject = (subject: string) =>
  /^(re|aw|rv)\s*:/i.test(subject) ? subject : `Re: ${subject}`;

/** Tiempo local de `datetime-local` (AAAA-MM-DDTHH:mm) a ISO. */
export const localToIso = (value: string): string | null => {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
