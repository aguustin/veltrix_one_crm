'use client';

import type {
  LeadTrashItem,
  OpportunityTrashItem,
  ProposalTrashItem,
  ServiceTrashItem,
  TrashItem,
} from '@crm/contracts';
import {
  Button,
  ConfirmDialog,
  DataTable,
  EmptyState,
  IconButton,
  PageHeader,
  toast,
  type ColumnDef,
} from '@crm/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, FileText, Handshake, RotateCcw, Target, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { customerHref, KindIcon, Member, When } from '@/components/customers/bits';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { refreshCustomers } from '@/lib/customers';
import { leadHref, refreshLeads } from '@/lib/leads';
import { opportunityHref, refreshOpportunities } from '@/lib/opportunities';
import { proposalHref, refreshProposals } from '@/lib/proposals';
import { refreshServices, serviceHref } from '@/lib/renewals';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';

type Item =
  | (TrashItem & { type: 'customer' })
  | (LeadTrashItem & { type: 'lead' })
  | (OpportunityTrashItem & { type: 'opportunity' })
  | (ProposalTrashItem & { type: 'proposal'; name: string })
  | (ServiceTrashItem & { type: 'service' });
const BASE = {
  customer: 'customers',
  lead: 'leads',
  opportunity: 'opportunities',
  proposal: 'proposals',
  service: 'services',
} as const;
const base = (x: Item) => BASE[x.type];
const hrefOf = (x: Item) =>
  x.type === 'customer'
    ? customerHref(x.id)
    : x.type === 'lead'
      ? leadHref(x.id)
      : x.type === 'proposal'
        ? proposalHref(x.id)
        : x.type === 'service'
          ? serviceHref(x.id)
          : opportunityHref(x.id);

/** Clientes, leads, oportunidades, propuestas y servicios eliminados, hasta que se borran definitivamente (D13). */
export function TrashPage() {
  const t = useTranslations();
  const format = useFormat();
  const router = useRouter();
  const client = useQueryClient();
  const { showError } = useErrors();
  const { can, hasFeature } = useSession();
  const trash = useQuery({
    queryKey: ['trash'],
    queryFn: async (): Promise<Item[]> => {
      const [customers, leads, opportunities, proposals, services] = await Promise.all([
        can('customers.delete')
          ? api<{ items: TrashItem[] }>('customers/trash')
          : { items: [] as TrashItem[] },
        can('leads.delete')
          ? api<{ items: LeadTrashItem[] }>('leads/trash')
          : { items: [] as LeadTrashItem[] },
        can('opportunities.delete')
          ? api<{ items: OpportunityTrashItem[] }>('opportunities/trash')
          : { items: [] as OpportunityTrashItem[] },
        can('proposals.delete')
          ? api<{ items: ProposalTrashItem[] }>('proposals/trash')
          : { items: [] as ProposalTrashItem[] },
        can('services.delete') && hasFeature('crm.renewals')
          ? api<{ items: ServiceTrashItem[] }>('services/trash')
          : { items: [] as ServiceTrashItem[] },
      ]);
      return [
        ...customers.items.map((x) => ({ ...x, type: 'customer' as const })),
        ...leads.items.map((x) => ({ ...x, type: 'lead' as const })),
        ...opportunities.items.map((x) => ({ ...x, type: 'opportunity' as const })),
        ...proposals.items.map((x) => ({
          ...x,
          type: 'proposal' as const,
          name: `${x.number} · ${x.title}`,
        })),
        ...services.items.map((x) => ({ ...x, type: 'service' as const })),
      ].sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
    },
  });
  const [purging, setPurging] = useState<Item | null>(null);
  const refresh = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ['trash'] }),
      refreshCustomers(client),
      refreshLeads(client),
      refreshOpportunities(client),
      refreshProposals(client),
      refreshServices(client),
    ]);

  const { mutate: restore, isPending: restoring } = useMutation({
    mutationFn: (item: Item) => api(`${base(item)}/${item.id}/restore`, { method: 'POST' }),
    onSuccess: (_, item) =>
      toast({
        title: t('trash.restored', { name: item.name }),
        action: {
          label: t('customers.open'),
          onClick: () => router.push(hrefOf(item)),
        },
      }),
    onError: showError,
    onSettled: refresh,
  });
  const purge = useMutation({
    mutationFn: (item: Item) => api(`${base(item)}/trash/${item.id}`, { method: 'DELETE' }),
    onSuccess: () => toast({ title: t('trash.purged') }),
    onError: showError,
    onSettled: () => {
      setPurging(null);
      void refresh();
    },
  });

  const columns = useMemo<ColumnDef<Item>[]>(
    () => [
      {
        accessorKey: 'name',
        header: t('common.name'),
        meta: { label: t('common.name') },
        cell: ({ row: { original: x } }) => (
          <span className="inline-flex items-center gap-2">
            {x.type === 'customer' ? (
              <KindIcon kind={x.kind} />
            ) : x.type === 'proposal' ? (
              <FileText
                size={16}
                strokeWidth={1.5}
                aria-label={t('nav.proposals')}
                className="text-ink-3 shrink-0"
              />
            ) : x.type === 'service' ? (
              <CalendarClock
                size={16}
                strokeWidth={1.5}
                aria-label={t('nav.renewals')}
                className="text-ink-3 shrink-0"
              />
            ) : x.type === 'opportunity' ? (
              <Handshake
                size={16}
                strokeWidth={1.5}
                aria-label={t('nav.opportunities')}
                className="text-ink-3 shrink-0"
              />
            ) : (
              <Target
                size={16}
                strokeWidth={1.5}
                aria-label={t('nav.leads')}
                className="text-ink-3 shrink-0"
              />
            )}
            {x.name}
          </span>
        ),
      },
      {
        accessorKey: 'deletedAt',
        header: t('trash.deletedAt'),
        meta: { label: t('trash.deletedAt') },
        cell: ({ row: { original: x } }) => <When iso={x.deletedAt} />,
      },
      {
        id: 'deletedBy',
        accessorFn: (x) => x.deletedBy?.name ?? '',
        header: t('trash.deletedBy'),
        meta: { label: t('trash.deletedBy') },
        cell: ({ row: { original: x } }) => (x.deletedBy ? <Member member={x.deletedBy} /> : null),
      },
      {
        accessorKey: 'purgeAt',
        header: t('trash.purgeAt'),
        meta: { label: t('trash.purgeAt') },
        cell: ({ row: { original: x } }) => format.date(x.purgeAt),
      },
      {
        id: 'restore',
        header: t('common.actions'),
        enableSorting: false,
        meta: { label: t('common.actions') },
        cell: ({ row: { original: x } }) => (
          <span className="inline-flex items-center gap-1">
            <Button size="sm" icon={RotateCcw} disabled={restoring} onClick={() => restore(x)}>
              {t('trash.restore')}
            </Button>
            <IconButton
              icon={Trash2}
              size="sm"
              label={t('trash.purge', { name: x.name })}
              onClick={() => setPurging(x)}
            />
          </span>
        ),
      },
    ],
    [t, format, restore, restoring],
  );

  return (
    <>
      <PageHeader title={t('settings.trash')} description={t('trash.description')} />
      {trash.error ? (
        <LoadError error={trash.error} retry={trash.refetch} />
      ) : (
        <DataTable
          caption={t('settings.trash')}
          columns={columns}
          data={trash.data ?? []}
          getRowId={(x) => x.id}
          loading={trash.isPending}
          empty={
            <EmptyState icon={Trash2} title={t('trash.empty')} description={t('trash.emptyBody')} />
          }
        />
      )}
      <ConfirmDialog
        key={purging?.id}
        open={purging !== null}
        onOpenChange={(open) => !open && setPurging(null)}
        title={t('trash.purgeTitle', { name: purging?.name ?? '' })}
        description={t('trash.purgeBody')}
        confirmLabel={t('trash.purgeAction')}
        danger
        loading={purge.isPending}
        typeToConfirm={{
          value: purging?.name.trim() ?? '',
          label: t('trash.typeName', { name: purging?.name ?? '' }),
        }}
        onConfirm={() => purging && purge.mutate(purging)}
      />
    </>
  );
}
