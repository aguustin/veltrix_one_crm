'use client';

import type { ActivityDto } from '@crm/contracts';
import { Badge, RichText } from '@crm/ui';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { threadHref } from '@/lib/communication';
import { ActivityLink, useOutcome } from './bits';

/** Lo registrado, en la línea de tiempo. */
export function ActivityCard({ activity: a }: { activity: ActivityDto }) {
  const t = useTranslations('activities');
  const outcome = useOutcome(a);
  const names = a.participants.map((p) => p.member?.name ?? p.person?.name ?? p.email);
  const facts = [
    a.direction && t(`directions.${a.direction}`),
    a.durationMinutes && t('minutes', { count: a.durationMinutes }),
    names.length > 0 && t('withPeople', { names: names.join(', ') }),
  ].filter(Boolean);
  return (
    <article className="border-line-strong bg-surface rounded-md border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <ActivityLink id={a.id} className="font-medium break-words">
          {a.subject}
        </ActivityLink>
        {outcome ? <Badge>{outcome}</Badge> : null}
      </div>
      {facts.length > 0 ? <p className="text-ink-3 text-xs">{facts.join(' · ')}</p> : null}
      {a.description ? <RichText doc={a.description} className="mt-1.5" /> : null}
      {a.emailThreadId ? (
        <Link
          href={threadHref(a.emailThreadId)}
          className="text-accent-ink mt-1.5 inline-block text-xs hover:underline"
        >
          {t('viewEmail')}
        </Link>
      ) : null}
    </article>
  );
}
