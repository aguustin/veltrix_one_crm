'use client';

import type { TrashItem } from '@crm/contracts';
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
import { RotateCcw, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { customerHref, KindIcon, Member, When } from '@/components/customers/bits';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';
import { refreshCustomers } from '@/lib/customers';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';

/** Registros eliminados, hasta que se borran definitivamente (D13). */
export function TrashPage() {
  const t = useTranslations();
  const format = useFormat();
  const router = useRouter();
  const client = useQueryClient();
  const { showError } = useErrors();
  const trash = useQuery({
    queryKey: ['trash'],
    queryFn: () => api<{ items: TrashItem[] }>('customers/trash'),
    select: (d) => d.items,
  });
  const [purging, setPurging] = useState<TrashItem | null>(null);
  const refresh = () =>
    Promise.all([client.invalidateQueries({ queryKey: ['trash'] }), refreshCustomers(client)]);

  const { mutate: restore, isPending: restoring } = useMutation({
    mutationFn: (item: TrashItem) => api(`customers/${item.id}/restore`, { method: 'POST' }),
    onSuccess: (_, item) =>
      toast({
        title: t('trash.restored', { name: item.name }),
        action: {
          label: t('customers.open'),
          onClick: () => router.push(customerHref(item.id)),
        },
      }),
    onError: showError,
    onSettled: refresh,
  });
  const purge = useMutation({
    mutationFn: (id: string) => api(`customers/trash/${id}`, { method: 'DELETE' }),
    onSuccess: () => toast({ title: t('trash.purged') }),
    onError: showError,
    onSettled: () => {
      setPurging(null);
      void refresh();
    },
  });

  const columns = useMemo<ColumnDef<TrashItem>[]>(
    () => [
      {
        accessorKey: 'name',
        header: t('common.name'),
        meta: { label: t('common.name') },
        cell: ({ row: { original: x } }) => (
          <span className="inline-flex items-center gap-2">
            <KindIcon kind={x.kind} />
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
        onConfirm={() => purging && purge.mutate(purging.id)}
      />
    </>
  );
}
