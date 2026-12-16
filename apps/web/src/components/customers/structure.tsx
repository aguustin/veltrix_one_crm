'use client';

import type { CompanyStructure, CustomerDto, StructureNode } from '@crm/contracts';
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  Field,
  Input,
  Select,
  Skeleton,
  cn,
  toast,
} from '@crm/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Network, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { refreshCustomers, useUpdateCustomer } from '@/lib/customers';
import { useErrors } from '@/lib/use-errors';
import { STRUCTURES } from './attributes';
import { CustomerLink } from './bits';
import { CustomerSelect } from './pickers';

/** Grupo empresarial al que pertenece la empresa, con sus sucursales y unidades. */
export function Structure({ customer }: { customer: CustomerDto }) {
  const t = useTranslations('structure');
  const { can } = useSession();
  const [dialog, setDialog] = useState<'parent' | 'child' | null>(null);
  const structure = useQuery({
    queryKey: ['customer', customer.id, 'structure'],
    queryFn: () => api<{ items: StructureNode[] }>(`customers/${customer.id}/structure`),
    select: (d) => d.items,
  });
  if (structure.error) return <LoadError error={structure.error} retry={structure.refetch} />;
  if (structure.isPending) return <Skeleton className="w-2/3" />;

  const nodes = structure.data;
  const ids = new Set(nodes.map((n) => n.party.id));
  // Un nodo cuya matriz no llegó en la respuesta se muestra como raíz.
  const roots = nodes.filter((n) => !n.parentId || !ids.has(n.parentId));
  const actions = customer.can.edit ? (
    <div className="flex flex-wrap gap-2">
      <Button onClick={() => setDialog('parent')}>
        {t(customer.company?.parent ? 'changeParent' : 'setParent')}
      </Button>
      {can('customers.create') ? (
        <Button icon={Plus} onClick={() => setDialog('child')}>
          {t('addChild')}
        </Button>
      ) : null}
    </div>
  ) : null;

  return (
    <div className="flex flex-col gap-4">
      {nodes.length <= 1 ? (
        <EmptyState
          icon={Network}
          title={t('empty')}
          description={t('emptyBody')}
          actions={actions}
        />
      ) : (
        <>
          {actions}
          <Branch nodes={nodes} level={roots} currentId={customer.id} />
        </>
      )}
      {dialog === 'parent' ? (
        <ParentDialog customer={customer} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === 'child' ? (
        <ChildDialog customer={customer} onClose={() => setDialog(null)} />
      ) : null}
    </div>
  );
}

function Branch({
  nodes,
  level,
  currentId,
  nested = false,
}: {
  nodes: StructureNode[];
  level: StructureNode[];
  currentId: string;
  nested?: boolean;
}) {
  const t = useTranslations('customers.structures');
  return (
    <ul className={cn('flex flex-col gap-1', nested && 'border-line ml-3 border-l pl-4')}>
      {level.map((n) => {
        const children = nodes.filter((x) => x.parentId === n.party.id);
        const current = n.party.id === currentId;
        return (
          <li key={n.party.id}>
            <div
              aria-current={current ? 'true' : undefined}
              className={cn(
                'flex items-center gap-2 rounded-sm px-2 py-1.5 text-sm',
                current && 'bg-accent-subtle font-medium',
              )}
            >
              {current ? n.party.name : <CustomerLink customer={n.party} />}
              <Badge>{t(n.structureType)}</Badge>
            </div>
            {children.length > 0 ? (
              <Branch nodes={nodes} level={children} currentId={currentId} nested />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function ParentDialog({ customer, onClose }: { customer: CustomerDto; onClose: () => void }) {
  const t = useTranslations();
  const client = useQueryClient();
  const current = customer.company?.parent ?? null;
  const [parentId, setParentId] = useState<string | null>(current?.id ?? null);
  const update = useUpdateCustomer();
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('structure.parentTitle', { name: customer.name })}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={parentId === (current?.id ?? null)}
            loading={update.isPending}
            onClick={() =>
              update.mutate(
                { id: customer.id, version: customer.version, parentCompanyId: parentId },
                {
                  onSuccess: () => {
                    void refreshCustomers(client);
                    onClose();
                  },
                },
              )
            }
          >
            {t('common.save')}
          </Button>
        </>
      }
    >
      <Field label={t('customers.fields.parentCompanyId')} hint={t('structure.parentHint')}>
        <CustomerSelect
          kind="company"
          clearable
          creatable
          exclude={[customer.id]}
          value={parentId}
          selectedLabel={parentId === current?.id ? current?.name : undefined}
          onChange={setParentId}
        />
      </Field>
    </Dialog>
  );
}

function ChildDialog({ customer, onClose }: { customer: CustomerDto; onClose: () => void }) {
  const t = useTranslations();
  const client = useQueryClient();
  const { showError } = useErrors();
  const [name, setName] = useState('');
  const [structureType, setType] = useState<CompanyStructure>('branch');
  const create = useMutation({
    mutationFn: () =>
      api('customers', {
        method: 'POST',
        body: { kind: 'company', name: name.trim(), structureType, parentCompanyId: customer.id },
      }),
    onSuccess: async () => {
      await refreshCustomers(client);
      toast({ title: t('customers.created', { name: name.trim() }) });
      onClose();
    },
    onError: showError,
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('structure.addChild')}
      dirty={name.trim() !== '' && !create.isSuccess}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            type="submit"
            form="add-child"
            variant="primary"
            disabled={!name.trim()}
            loading={create.isPending}
          >
            {t('structure.addChild')}
          </Button>
        </>
      }
    >
      <form
        id="add-child"
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) create.mutate();
        }}
      >
        <Field label={t('customers.fields.name')} required>
          <Input
            autoFocus
            maxLength={300}
            placeholder={t('structure.childPlaceholder', { name: customer.name })}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label={t('customers.fields.structureType')}>
          <Select
            value={structureType}
            onChange={(e) => setType(e.target.value as CompanyStructure)}
          >
            {STRUCTURES.filter((s) => s !== 'group').map((s) => (
              <option key={s} value={s}>
                {t(`customers.structures.${s}`)}
              </option>
            ))}
          </Select>
        </Field>
      </form>
    </Dialog>
  );
}
