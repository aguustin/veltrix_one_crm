'use client';

import type { CustomerEcosystemDto, SubjectCandidate } from '@crm/contracts';
import {
  Badge,
  Banner,
  Button,
  Card,
  Dialog,
  EmptyState,
  Field,
  Input,
  Skeleton,
  toast,
} from '@crm/ui';
import { Link2, Link2Off, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { LoadError } from '@/components/load-error';
import {
  useLinkSubject,
  usePurchaseSummary,
  useSubjectCandidates,
  useSupportSummary,
  useUnlinkSubject,
} from '@/lib/ecosystem';
import { useDebounced } from '@/lib/use-debounced';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';

/**
 * E17: pestaña Ecosistema del cliente. Vínculo con la identidad global, tickets de Desk y compras
 * de Commerce. Lo que llega de otros productos es de sólo lectura y depende de sus políticas.
 */
export function EcosystemTab({
  customerId,
  data,
}: {
  customerId: string;
  data: CustomerEcosystemDto;
}) {
  const t = useTranslations('ecosystem');
  const format = useFormat();
  const [linking, setLinking] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
  const { link } = data;

  return (
    <div className="flex flex-col gap-4">
      <Card
        title={t('identity.title')}
        description={t('identity.hint')}
        action={
          data.canLink ? (
            <Button size="sm" icon={Link2} onClick={() => setLinking(true)}>
              {t('identity.link')}
            </Button>
          ) : data.canUnlink ? (
            <Button size="sm" variant="tertiary" icon={Link2Off} onClick={() => setUnlinking(true)}>
              {t('identity.unlink')}
            </Button>
          ) : null
        }
      >
        {link ? (
          <p className="text-sm">
            {t('identity.linked', {
              method: t(`identity.methods.${link.method}`),
              date: format.date(link.linkedAt),
              by: link.linkedBy?.name ?? t('identity.system'),
            })}
            <span className="text-ink-3 ml-2 font-mono text-xs">{link.subjectId}</span>
          </p>
        ) : (
          <p className="text-ink-2 text-sm">{t('identity.notLinked')}</p>
        )}
      </Card>

      {link && data.support && data.support.criticalTickets > 0 ? (
        <Banner tone="warn">
          {t('support.criticalSignal', { count: data.support.criticalTickets })}
        </Banner>
      ) : null}

      {link && data.canViewSupport ? <Support customerId={customerId} /> : null}
      {link && data.canViewPurchases ? <Purchases customerId={customerId} /> : null}

      {linking ? <LinkDialog customerId={customerId} onClose={() => setLinking(false)} /> : null}
      {unlinking ? (
        <UnlinkDialog customerId={customerId} onClose={() => setUnlinking(false)} />
      ) : null}
    </div>
  );
}

function Unavailable({ reason }: { reason: 'not_linked' | 'not_shared' | 'unavailable' }) {
  const t = useTranslations('ecosystem');
  return <p className="text-ink-2 text-sm">{t(`unavailable.${reason}`)}</p>;
}

function Support({ customerId }: { customerId: string }) {
  const t = useTranslations('ecosystem.support');
  const format = useFormat();
  const query = useSupportSummary(customerId, true);
  return (
    <Card title={t('title')} description={t('hint')}>
      {query.isPending ? (
        <Skeleton className="h-16" />
      ) : query.isError ? (
        <LoadError error={query.error} retry={() => query.refetch()} />
      ) : !query.data.available ? (
        <Unavailable reason={query.data.reason} />
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-sm">
            {t('counts', {
              open: query.data.openTickets,
              critical: query.data.criticalTickets,
            })}
          </p>
          {query.data.tickets.length ? (
            <ul className="divide-line divide-y text-sm">
              {query.data.tickets.map((ticket) => (
                <li key={ticket.id} className="flex items-center gap-3 py-2">
                  <span className="text-ink-3 font-mono text-xs">{ticket.id}</span>
                  <span className="min-w-0 flex-1 truncate">{ticket.subject}</span>
                  {ticket.priority === 'critical' ? (
                    <Badge tone="danger" icon={TriangleAlert}>
                      {t('critical')}
                    </Badge>
                  ) : null}
                  <span className="text-ink-3 text-xs">{format.relative(ticket.updatedAt)}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}
    </Card>
  );
}

function Purchases({ customerId }: { customerId: string }) {
  const t = useTranslations('ecosystem.purchases');
  const query = usePurchaseSummary(customerId, true);
  return (
    <Card title={t('title')} description={t('hint')}>
      {query.isPending ? (
        <Skeleton className="h-16" />
      ) : query.isError ? (
        <LoadError error={query.error} retry={() => query.refetch()} />
      ) : !query.data.available ? (
        <Unavailable reason={query.data.reason} />
      ) : query.data.periods.length === 0 ? (
        <p className="text-ink-2 text-sm">{t('empty')}</p>
      ) : (
        <PurchasesTable periods={query.data.periods} currency={query.data.currency} />
      )}
    </Card>
  );
}

function PurchasesTable({
  periods,
  currency,
}: {
  periods: { period: string; total: string; orders: number }[];
  currency: string;
}) {
  const t = useTranslations('ecosystem.purchases');
  const format = useFormat();
  return (
    <table className="w-full text-sm">
      <thead className="text-ink-2 text-left">
        <tr>
          <th className="py-1 font-medium">{t('period')}</th>
          <th className="py-1 text-right font-medium">{t('orders')}</th>
          <th className="py-1 text-right font-medium">{t('total')}</th>
        </tr>
      </thead>
      <tbody>
        {periods.map((p) => (
          <tr key={p.period} className="border-line border-t">
            <td className="py-1">{p.period}</td>
            <td className="py-1 text-right tabular-nums">{p.orders}</td>
            <td className="py-1 text-right tabular-nums">{format.money(p.total, currency)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function LinkDialog({ customerId, onClose }: { customerId: string; onClose: () => void }) {
  const t = useTranslations('ecosystem.identity');
  const ui = useTranslations('ui');
  const { showError } = useErrors();
  const [q, setQ] = useState('');
  const debounced = useDebounced(q, 300);
  const candidates = useSubjectCandidates(customerId, debounced);
  const link = useLinkSubject(customerId);
  const [selected, setSelected] = useState<SubjectCandidate | null>(null);

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('linkTitle')}
      description={t('linkHint')}
      footer={
        <>
          <Button variant="tertiary" onClick={onClose}>
            {ui('cancel')}
          </Button>
          <Button
            variant="primary"
            disabled={!selected}
            loading={link.isPending}
            onClick={() =>
              selected &&
              link.mutate(selected.subjectId, {
                onSuccess: () => {
                  toast({ title: t('linkedToast') });
                  onClose();
                },
                onError: showError,
              })
            }
          >
            {t('link')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t('search')}>
          <Input value={q} autoFocus maxLength={100} onChange={(e) => setQ(e.target.value)} />
        </Field>
        {debounced.trim().length < 2 ? null : candidates.isPending ? (
          <Skeleton className="h-12" />
        ) : candidates.isError ? (
          <LoadError error={candidates.error} retry={() => candidates.refetch()} />
        ) : candidates.data.items.length === 0 ? (
          <EmptyState icon={Link2} title={t('noCandidates')} />
        ) : (
          <ul className="flex flex-col gap-1" role="listbox" aria-label={t('candidates')}>
            {candidates.data.items.map((c) => (
              <li key={c.subjectId}>
                <button
                  type="button"
                  role="option"
                  aria-selected={selected?.subjectId === c.subjectId}
                  onClick={() => setSelected(c)}
                  className={`flex w-full items-center gap-3 rounded-md border px-3 py-2 text-left text-sm ${
                    selected?.subjectId === c.subjectId
                      ? 'border-accent bg-accent-subtle'
                      : 'border-line hover:bg-muted'
                  }`}
                >
                  <span className="min-w-0 flex-1 truncate font-medium">{c.displayName}</span>
                  {c.products.map((p) => (
                    <Badge key={p}>{t(`products.${p}`)}</Badge>
                  ))}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}

function UnlinkDialog({ customerId, onClose }: { customerId: string; onClose: () => void }) {
  const t = useTranslations('ecosystem.identity');
  const ui = useTranslations('ui');
  const { showError } = useErrors();
  const unlink = useUnlinkSubject(customerId);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('unlinkTitle')}
      description={t('unlinkHint')}
      footer={
        <>
          <Button variant="tertiary" onClick={onClose}>
            {ui('cancel')}
          </Button>
          <Button
            variant="danger"
            loading={unlink.isPending}
            onClick={() =>
              unlink.mutate(undefined, {
                onSuccess: () => {
                  toast({ title: t('unlinkedToast') });
                  onClose();
                },
                onError: showError,
              })
            }
          >
            {t('unlink')}
          </Button>
        </>
      }
    >
      <p className="text-sm">{t('unlinkBody')}</p>
    </Dialog>
  );
}
