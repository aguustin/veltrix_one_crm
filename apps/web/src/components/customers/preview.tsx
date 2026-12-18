'use client';

import { buttonClass, Drawer, IconButton, Skeleton } from '@crm/ui';
import { ChevronDown, ChevronUp, SquareArrowOutUpRight } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { LoadError } from '@/components/load-error';
import { useCustomer } from '@/lib/customers';
import { AttributesPanel } from './attributes';
import { customerHref, KindIcon, Member, StatusBadge } from './bits';
import { PinnedNotes } from './notes';
import { customerRef } from '@/lib/records';

/** Vista previa desde el listado, sin perder la posición. */
export function CustomerPreview({
  id,
  onClose,
  onPrevious,
  onNext,
}: {
  id: string;
  onClose: () => void;
  onPrevious: (() => void) | null;
  onNext: (() => void) | null;
}) {
  const t = useTranslations('customers');
  const customer = useCustomer(id);
  const data = customer.data;
  return (
    <Drawer
      open
      onOpenChange={(open) => !open && onClose()}
      title={
        data ? (
          <span className="flex min-w-0 items-center gap-2">
            <KindIcon kind={data.kind} />
            <span className="truncate">{data.name}</span>
          </span>
        ) : (
          t('preview')
        )
      }
      footer={
        <>
          <span className="mr-auto flex gap-1">
            <IconButton
              icon={ChevronUp}
              label={t('previous')}
              disabled={!onPrevious}
              onClick={() => onPrevious?.()}
            />
            <IconButton
              icon={ChevronDown}
              label={t('next')}
              disabled={!onNext}
              onClick={() => onNext?.()}
            />
          </span>
          <Link href={customerHref(id)} className={buttonClass('primary')}>
            <SquareArrowOutUpRight size={16} strokeWidth={1.5} aria-hidden />
            {t('openRecord')}
          </Link>
        </>
      }
    >
      {customer.error ? (
        <LoadError error={customer.error} retry={customer.refetch} />
      ) : data ? (
        <>
          <div className="mb-2 flex flex-wrap items-center gap-3 text-sm">
            <StatusBadge status={data.relationshipStatus} />
            <Member member={data.owner} />
            {data.team ? <span className="text-ink-2">{data.team.name}</span> : null}
          </div>
          <PinnedNotes record={customerRef(id)} />
          <AttributesPanel customer={data} />
        </>
      ) : (
        <div aria-busy className="flex flex-col gap-3">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className={i % 2 ? 'w-2/3' : 'w-5/6'} />
          ))}
        </div>
      )}
    </Drawer>
  );
}
