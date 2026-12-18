'use client';

import { Button, EmptyState, Skeleton } from '@crm/ui';
import { FileText, Plus } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { proposalHref, useProposals } from '@/lib/proposals';
import { useFormat } from '@/lib/use-format';
import { Money, ProposalStatusBadge } from './bits';
import { CreateProposalDialog } from './create';

/**
 * Pestaña Propuestas de la oportunidad o del cliente. Sólo desde la oportunidad se crea una
 * propuesta: siempre pertenece a una.
 */
export function RecordProposals({
  partyId,
  opportunity,
}: {
  partyId?: string;
  opportunity?: { id: string; name: string; currency: string | null; open: boolean };
}) {
  const t = useTranslations('proposals');
  const vt = useTranslations('proposals');
  const format = useFormat();
  const { can } = useSession();
  const [creating, setCreating] = useState(false);
  const query = useMemo(
    () => ({
      tab: 'all' as const,
      sort: 'updatedAt' as const,
      dir: 'desc' as const,
      ...(opportunity ? { opportunityId: opportunity.id } : {}),
      ...(partyId ? { partyId } : {}),
    }),
    [opportunity, partyId],
  );
  const list = useProposals(query, 100);
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const create =
    opportunity?.open && can('proposals.create') ? (
      <Button icon={Plus} onClick={() => setCreating(true)}>
        {t('new')}
      </Button>
    ) : null;

  let body: React.ReactNode;
  if (list.error && !list.data) body = <LoadError error={list.error} retry={list.refetch} />;
  else if (list.isPending) body = <Skeleton className="h-24" />;
  else if (rows.length === 0)
    body = <EmptyState icon={FileText} title={t('noneForRecord')} actions={create} />;
  else
    body = (
      <>
        {create ? <div className="flex justify-end">{create}</div> : null}
        <ul className="divide-line flex flex-col divide-y">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="flex min-w-0 flex-col gap-1">
                <Link
                  href={proposalHref(r.id)}
                  className="hover:text-accent-ink truncate font-medium hover:underline"
                >
                  {r.number} · {r.title}
                </Link>
                <span className="flex flex-wrap items-center gap-2 text-sm">
                  <ProposalStatusBadge status={r.status} />
                  <span className="text-ink-2">
                    {vt('versionShort', { version: r.versionNumber })}
                  </span>
                  {partyId && !opportunity ? (
                    <span className="text-ink-2 truncate">{r.opportunity.name}</span>
                  ) : null}
                </span>
              </div>
              <div className="flex flex-col items-end gap-1 text-sm">
                <Money value={r.total} currency={r.currency} />
                <span className="text-ink-2 text-xs">
                  {t('validUntilOn', { date: format.day(r.validUntil) })}
                </span>
              </div>
            </li>
          ))}
        </ul>
      </>
    );
  return (
    <div className="flex flex-col gap-3">
      {body}
      {creating && opportunity ? (
        <CreateProposalDialog
          opportunity={opportunity}
          others={rows}
          onClose={() => setCreating(false)}
        />
      ) : null}
    </div>
  );
}
