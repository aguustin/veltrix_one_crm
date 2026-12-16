'use client';

import type { CustomerDto, ShareDto } from '@crm/contracts';
import {
  Button,
  Dialog,
  Field,
  IconButton,
  Input,
  Select,
  Skeleton,
  toast,
  UserChip,
} from '@crm/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api } from '@/lib/client-api';
import { refreshCustomers } from '@/lib/customers';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';
import { MemberSelect, TeamSelect } from './pickers';

/** Cambia responsable y equipo. Actividades y oportunidades se suman cuando existan sus módulos. */
export function TransferDialog({
  customer,
  onClose,
}: {
  customer: CustomerDto;
  onClose: () => void;
}) {
  const t = useTranslations();
  const client = useQueryClient();
  const { showError } = useErrors();
  const [ownerId, setOwnerId] = useState<string | null>(customer.owner.id);
  const [teamId, setTeamId] = useState<string | null>(customer.team?.id ?? null);
  const ownerChanged = ownerId !== null && ownerId !== customer.owner.id;
  const teamChanged = teamId !== (customer.team?.id ?? null);
  const transfer = useMutation({
    mutationFn: () =>
      api(`customers/${customer.id}/transfer`, {
        method: 'POST',
        body: { ...(ownerChanged ? { ownerId } : {}), ...(teamChanged ? { teamId } : {}) },
      }),
    onSuccess: () => {
      toast({ title: t('customers.transferred') });
      onClose();
    },
    onError: showError,
    onSettled: () => refreshCustomers(client, customer.id),
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('customers.transferTitle', { name: customer.name })}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!ownerChanged && !teamChanged}
            loading={transfer.isPending}
            onClick={() => transfer.mutate()}
          >
            {t('customers.transfer')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('customers.columns.owner')} hint={t('customers.transferHint')}>
          <MemberSelect
            value={ownerId}
            selectedLabel={ownerId === customer.owner.id ? customer.owner.name : undefined}
            onChange={setOwnerId}
          />
        </Field>
        <Field label={t('customers.columns.team')}>
          <TeamSelect value={teamId} onChange={setTeamId} />
        </Field>
      </div>
    </Dialog>
  );
}

/** Da acceso puntual a una persona o un equipo que por su rol no vería este registro. */
export function ShareDialog({ customer, onClose }: { customer: CustomerDto; onClose: () => void }) {
  const t = useTranslations();
  const format = useFormat();
  const client = useQueryClient();
  const { showError } = useErrors();
  const queryKey = ['customer', customer.id, 'shares'];
  const shares = useQuery({
    queryKey,
    queryFn: () => api<{ items: ShareDto[] }>(`customers/${customer.id}/shares`),
    select: (d) => d.items,
  });
  const [target, setTarget] = useState<'member' | 'team'>('member');
  const [id, setId] = useState<string | null>(null);
  const [access, setAccess] = useState<'read' | 'edit'>('read');
  const [expires, setExpires] = useState('');
  const refresh = () => client.invalidateQueries({ queryKey });

  const add = useMutation({
    mutationFn: () =>
      api(`customers/${customer.id}/shares`, {
        method: 'POST',
        body: {
          ...(target === 'member' ? { memberId: id } : { teamId: id }),
          access,
          // Vence al terminar el día elegido.
          ...(expires ? { expiresAt: new Date(`${expires}T23:59:59`).toISOString() } : {}),
        },
      }),
    onSuccess: () => {
      setId(null);
      setExpires('');
      toast({ title: t('sharing.shared') });
    },
    onError: showError,
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: (shareId: string) =>
      api(`customers/${customer.id}/shares/${shareId}`, { method: 'DELETE' }),
    onError: showError,
    onSettled: refresh,
  });

  return (
    <Dialog
      open
      size="lg"
      onOpenChange={(open) => !open && onClose()}
      title={t('sharing.title', { name: customer.name })}
      description={t('sharing.description')}
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (id) add.mutate();
        }}
      >
        <div className="grid gap-4 sm:grid-cols-[140px_1fr]">
          <Field label={t('sharing.with')}>
            <Select
              value={target}
              onChange={(e) => {
                setTarget(e.target.value as typeof target);
                setId(null);
              }}
            >
              <option value="member">{t('sharing.member')}</option>
              <option value="team">{t('sharing.team')}</option>
            </Select>
          </Field>
          <Field label={t(target === 'member' ? 'sharing.member' : 'sharing.team')}>
            {target === 'member' ? (
              <MemberSelect value={id} onChange={setId} />
            ) : (
              <TeamSelect value={id} onChange={setId} />
            )}
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-[140px_1fr_auto] sm:items-end">
          <Field label={t('sharing.access')}>
            <Select value={access} onChange={(e) => setAccess(e.target.value as typeof access)}>
              <option value="read">{t('sharing.read')}</option>
              <option value="edit">{t('sharing.edit')}</option>
            </Select>
          </Field>
          <Field label={t('sharing.expires')}>
            <Input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
          </Field>
          <Button type="submit" variant="primary" disabled={!id} loading={add.isPending}>
            {t('sharing.share')}
          </Button>
        </div>
      </form>
      <section className="border-line mt-5 border-t pt-4">
        <h3 className="mb-2 text-sm font-semibold">{t('sharing.current')}</h3>
        {shares.isPending ? (
          <Skeleton className="w-2/3" />
        ) : !shares.data?.length ? (
          <p className="text-ink-3 text-sm">{t('sharing.empty')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {shares.data.map((s) => {
              const name = s.member?.name ?? s.team?.name ?? '';
              return (
                <li key={s.id} className="flex items-center gap-3 text-sm">
                  <span className="min-w-0 flex-1">
                    <UserChip
                      name={name}
                      src={s.member?.avatarUrl}
                      detail={[
                        t(s.access === 'edit' ? 'sharing.edit' : 'sharing.read'),
                        s.expiresAt ? t('sharing.until', { date: format.date(s.expiresAt) }) : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    />
                  </span>
                  <IconButton
                    icon={X}
                    label={t('sharing.remove', { name })}
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(s.id)}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </Dialog>
  );
}
