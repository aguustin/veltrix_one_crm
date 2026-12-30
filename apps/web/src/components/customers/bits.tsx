'use client';

import type { CustomerRef, MemberRef, PartyKind, RelationshipStatus } from '@crm/contracts';
import { Badge, CategoryBadge, Tip, UserChip, type Tone } from '@crm/ui';
import { Building2, Lock, UserRound } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useActivityUi } from '@/components/activities/ui-context';
import { useLookups } from '@/lib/customers';
import { useFormat } from '@/lib/use-format';
import { track } from '@/lib/usage';

const STATUS_TONE: Record<RelationshipStatus, Tone> = {
  contact: 'neutral',
  prospect: 'accent',
  customer: 'ok',
  former_customer: 'warn',
};
export const STATUSES = Object.keys(STATUS_TONE) as RelationshipStatus[];

export function StatusBadge({ status }: { status: RelationshipStatus }) {
  const t = useTranslations('customers.statuses');
  return <Badge tone={STATUS_TONE[status]}>{t(status)}</Badge>;
}

export function KindIcon({ kind, size = 16 }: { kind: PartyKind; size?: number }) {
  const t = useTranslations('customers.kinds');
  const Icon = kind === 'company' ? Building2 : UserRound;
  return (
    <span role="img" aria-label={t(kind)} className="text-ink-3 inline-grid shrink-0">
      <Icon size={size} strokeWidth={1.5} aria-hidden />
    </span>
  );
}

export const customerHref = (id: string) => `/customers/${id}`;

/** Enlace a una ficha. Fuera del alcance de quien consulta es sólo el nombre (D25). */
export function CustomerLink({ customer, icon }: { customer: CustomerRef; icon?: boolean }) {
  const t = useTranslations('customers');
  const name = <span className="truncate">{customer.name}</span>;
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-1.5 align-bottom">
      {icon ? <KindIcon kind={customer.kind} /> : null}
      {customer.restricted ? (
        <Tip label={t('restricted')}>
          <span tabIndex={0} className="inline-flex min-w-0 items-center gap-1">
            {name}
            <Lock size={12} strokeWidth={1.5} aria-label={t('restricted')} className="shrink-0" />
          </span>
        </Tip>
      ) : (
        <Link
          href={customerHref(customer.id)}
          className="hover:text-accent-ink inline-flex min-w-0 hover:underline"
        >
          {name}
        </Link>
      )}
    </span>
  );
}

export function Tags({ ids }: { ids: string[] }) {
  const { data } = useLookups();
  const tags = (data?.tags ?? []).filter((x) => ids.includes(x.id));
  if (tags.length === 0) return null;
  return (
    <span className="inline-flex max-w-full flex-wrap gap-1 align-middle">
      {tags.map((x) => (
        <CategoryBadge key={x.id} color={x.color}>
          {x.name}
        </CategoryBadge>
      ))}
    </span>
  );
}

export const Member = ({ member }: { member: MemberRef }) => (
  <UserChip name={member.name} src={member.avatarUrl} />
);

/** Fecha relativa con la absoluta como ayuda. */
export function When({ iso }: { iso: string }) {
  const format = useFormat();
  return (
    <time dateTime={iso} title={format.dateTime(iso)}>
      {format.relative(iso)}
    </time>
  );
}

/** Fecha de la próxima actividad. En rojo si ya venció. */
export function NextActivity({ iso }: { iso: string }) {
  const { now } = useFormat();
  return (
    <span className={Date.parse(iso) < now.getTime() ? 'text-danger' : undefined}>
      <When iso={iso} />
    </span>
  );
}

const PUNCTUATION = /[\s().-]/g;
export const contactHref = (type: string, value: string): string | null => {
  if (type === 'email') return `mailto:${value}`;
  if (type === 'phone' || type === 'mobile') return `tel:${value.replace(PUNCTUATION, '')}`;
  if (type === 'whatsapp') return `https://wa.me/${value.replace(/\D/g, '')}`;
  return null;
};
export function ContactLink({
  type,
  value,
  record,
}: {
  type: string;
  value: string;
  /** Tras llamar, se ofrece registrar la llamada en este registro. */
  record?: { id: string; name: string; restricted?: boolean };
}) {
  const { called } = useActivityUi();
  const href = contactHref(type, value);
  if (!href) return <>{value}</>;
  return (
    <a
      href={href}
      onClick={() => {
        if (href.startsWith('tel:')) track('call_started');
        if (record && !record.restricted && href.startsWith('tel:')) called(record);
      }}
      {...(type === 'whatsapp' ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      className="hover:text-accent-ink break-all hover:underline"
    >
      {value}
    </a>
  );
}
