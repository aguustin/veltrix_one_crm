'use client';

import type { PoolDto, SavePool } from '@crm/contracts';
import {
  Badge,
  Button,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Field,
  Input,
  Segmented,
  Switch,
  toast,
} from '@crm/ui';
import { Pencil, Plus, Trash2, Users, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { MemberSelect } from '@/components/customers/pickers';
import { LoadError } from '@/components/load-error';
import { knownNames } from '@/lib/customers';
import { useDeletePool, usePools, useSavePool } from '@/lib/automations';
import { useErrors } from '@/lib/use-errors';
import { useCanManage } from './bits';

/** Grupos de reparto de leads: round-robin o ponderado; sólo reciben quienes están activos (D20). */
export function PoolsTab() {
  const t = useTranslations('automations.pools');
  const pools = usePools();
  const canManage = useCanManage();
  const [editing, setEditing] = useState<PoolDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<PoolDto | null>(null);
  const remove = useDeletePool();
  const { showError } = useErrors();
  if (pools.error && !pools.data) return <LoadError error={pools.error} retry={pools.refetch} />;
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-ink-2 text-sm">{t('intro')}</p>
        {canManage ? (
          <Button icon={Plus} onClick={() => setEditing('new')}>
            {t('new')}
          </Button>
        ) : null}
      </div>
      {pools.data && pools.data.length === 0 ? (
        <EmptyState icon={Users} title={t('empty')} description={t('emptyHint')} />
      ) : null}
      <ul className="grid gap-3 md:grid-cols-2">
        {(pools.data ?? []).map((p) => (
          <li key={p.id} className="border-line bg-surface rounded-lg border p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-medium">{p.name}</h3>
                <p className="text-ink-3 text-xs">{t(`strategies.${p.strategy}`)}</p>
              </div>
              {canManage ? (
                <div className="flex gap-1">
                  <Button
                    variant="tertiary"
                    size="sm"
                    icon={Pencil}
                    aria-label={t('edit')}
                    onClick={() => setEditing(p)}
                  />
                  <Button
                    variant="tertiary"
                    size="sm"
                    icon={Trash2}
                    aria-label={t('delete')}
                    onClick={() => setDeleting(p)}
                  />
                </div>
              ) : null}
            </div>
            <ul className="mt-3 space-y-1 text-sm">
              {p.members.map((m) => (
                <li key={m.member.id} className="flex items-center justify-between gap-2">
                  <span className={m.active ? '' : 'text-ink-3 line-through'}>{m.member.name}</span>
                  <span className="text-ink-3 flex items-center gap-2 text-xs">
                    {p.strategy === 'weighted' ? t('weightValue', { weight: m.weight }) : null}
                    <span>{t('assigned', { count: m.assigned })}</span>
                    {!m.active ? <Badge tone="warn">{t('inactive')}</Badge> : null}
                  </span>
                </li>
              ))}
            </ul>
            {p.usedBy.length > 0 ? (
              <p className="text-ink-3 mt-3 text-xs">
                {t('usedBy', { names: p.usedBy.map((r) => r.name).join(', ') })}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
      {editing ? (
        <PoolDialog pool={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setDeleting(null)}
          title={t('deleteTitle', { name: deleting.name })}
          description={t('deleteDescription')}
          confirmLabel={t('delete')}
          danger
          loading={remove.isPending}
          onConfirm={() =>
            remove.mutate(deleting.id, {
              onSuccess: () => {
                toast({ title: t('deleted') });
                setDeleting(null);
              },
              onError: showError,
            })
          }
        />
      ) : null}
    </div>
  );
}

function PoolDialog({ pool, onClose }: { pool: PoolDto | null; onClose: () => void }) {
  const t = useTranslations('automations.pools');
  const save = useSavePool();
  const { showError } = useErrors();
  const [name, setName] = useState(pool?.name ?? '');
  const [strategy, setStrategy] = useState<SavePool['strategy']>(pool?.strategy ?? 'round_robin');
  const [members, setMembers] = useState<SavePool['members']>(
    pool?.members.map((m) => {
      knownNames.set(m.member.id, m.member.name);
      return { memberId: m.member.id, weight: m.weight, active: m.active };
    }) ?? [],
  );
  const [dirty, setDirty] = useState(false);
  const update = (i: number, patch: Partial<SavePool['members'][number]>) => {
    setDirty(true);
    setMembers(members.map((m, j) => (j === i ? { ...m, ...patch } : m)));
  };
  const submit = () =>
    save.mutate(
      {
        ...(pool ? { id: pool.id, version: pool.version } : {}),
        name: name.trim(),
        strategy,
        members,
      },
      {
        onSuccess: () => {
          toast({ title: t('saved') });
          onClose();
        },
        onError: showError,
      },
    );
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={pool ? t('editTitle') : t('newTitle')}
      dirty={dirty}
      footer={
        <>
          <Button variant="tertiary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            loading={save.isPending}
            disabled={!name.trim() || members.length === 0}
            onClick={submit}
          >
            {t('save')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label={t('name')} required>
          <Input
            value={name}
            maxLength={120}
            onChange={(e) => {
              setDirty(true);
              setName(e.target.value);
            }}
          />
        </Field>
        <Segmented
          label={t('strategy')}
          value={strategy}
          onChange={(v) => {
            setDirty(true);
            setStrategy(v);
          }}
          options={(['round_robin', 'weighted'] as const).map((s) => ({
            value: s,
            label: t(`strategies.${s}`),
          }))}
        />
        <p className="text-ink-3 text-xs">{t(`strategyHints.${strategy}`)}</p>
        <div className="space-y-2">
          <span className="text-sm font-medium">{t('members')}</span>
          {members.map((m, i) => (
            <div key={m.memberId} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-sm">
                {knownNames.get(m.memberId) ?? '…'}
              </span>
              {strategy === 'weighted' ? (
                <Input
                  type="number"
                  min={1}
                  max={100}
                  className="w-20"
                  aria-label={t('weight')}
                  value={m.weight}
                  onChange={(e) =>
                    update(i, { weight: Math.max(1, Math.min(100, Number(e.target.value) || 1)) })
                  }
                />
              ) : null}
              <label className="flex items-center gap-1 text-xs">
                <Switch checked={m.active} onCheckedChange={(v) => update(i, { active: v })} />
                {t('active')}
              </label>
              <Button
                variant="tertiary"
                size="sm"
                icon={X}
                aria-label={t('remove')}
                onClick={() => {
                  setDirty(true);
                  setMembers(members.filter((_, j) => j !== i));
                }}
              />
            </div>
          ))}
          {members.length < 50 ? (
            <MemberSelect
              value={null}
              placeholder={t('addMember')}
              onChange={(id) => {
                if (!id || members.some((m) => m.memberId === id)) return;
                setDirty(true);
                setMembers([...members, { memberId: id, weight: 1, active: true }]);
              }}
            />
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
