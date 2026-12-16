'use client';

import type {
  CustomerRow,
  CustomerPage,
  CustomFieldDto,
  ListKey,
  UpdateCustomer,
} from '@crm/contracts';
import { InlineActions, Select, type ColumnDef } from '@crm/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useMemo, useState, type ReactNode } from 'react';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { refreshCustomers, useLookups, useUpdateCustomer } from '@/lib/customers';
import { countryName } from '@/lib/intl';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';
import { useLabel } from '@/lib/use-label';
import {
  ContactLink,
  customerHref,
  CustomerLink,
  KindIcon,
  Member,
  NextActivity,
  StatusBadge,
  STATUSES,
  Tags,
  When,
} from './bits';
import { CustomFieldInput, useCustomFields, useCustomFieldValue } from './custom-fields';
import { ListSelect, MemberSelect, TagSelect } from './pickers';

type Column = ColumnDef<CustomerRow>;
type Refs = CustomerPage['refs'];

/** Editor de celda que guarda al confirmar. */
function CellEditor<T>({
  initial,
  children,
  onSave,
  onCancel,
}: {
  initial: T;
  children: (value: T, onChange: (value: T) => void) => ReactNode;
  onSave: (value: T) => Promise<unknown>;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [saving, setSaving] = useState(false);
  return (
    <span
      className="block py-1"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented) onCancel();
      }}
    >
      {children(value, setValue)}
      <InlineActions
        loading={saving}
        onCancel={onCancel}
        onSave={() => {
          setSaving(true);
          // El aviso del error ya se mostró: la celda queda abierta con lo escrito.
          onSave(value).then(onCancel, () => setSaving(false));
        }}
      />
    </span>
  );
}

/** Columnas del listado: nativas y personalizadas. Las editables se guardan desde la celda. */
export function useColumns(refs: Refs): Column[] {
  const t = useTranslations('customers');
  const label = useLabel();
  const format = useFormat();
  const client = useQueryClient();
  const { can } = useSession();
  const { showError } = useErrors();
  const { data: lookups } = useLookups();
  const customFields = useCustomFields();
  const customValue = useCustomFieldValue();
  const { mutateAsync: update } = useUpdateCustomer();
  const { mutateAsync: transfer } = useMutation({
    mutationFn: ({ id, ownerId }: { id: string; ownerId: string }) =>
      api(`customers/${id}/transfer`, { method: 'POST', body: { ownerId } }),
    onSuccess: (_, { id }) => refreshCustomers(client, id),
    onError: showError,
  });
  const canEdit = can('customers.edit');
  const canAssign = can('customers.assign');

  return useMemo(() => {
    const save = (row: CustomerRow, patch: Omit<UpdateCustomer, 'version'>) =>
      update({ id: row.id, version: row.version, ...patch });
    const column = (
      id: string,
      cell: (row: CustomerRow) => ReactNode,
      rest: Partial<Column> & { size?: number } = {},
      name = t(`columns.${id}`),
    ): Column =>
      ({
        id,
        header: name,
        enableSorting: false,
        cell: ({ row }) => cell(row.original),
        ...rest,
        meta: { label: name, ...rest.meta },
      }) as Column;

    const listColumn = (
      id: 'industryId' | 'segmentId' | 'sizeId',
      list: ListKey,
      applies: (row: CustomerRow) => boolean = () => true,
    ) =>
      column(
        id,
        (r) => {
          const found = lookups?.lists[list]?.find((v) => v.id === r[id]);
          return found ? label(found.label) : null;
        },
        canEdit
          ? {
              meta: {
                canEdit: applies,
                edit: (r, close) => (
                  <CellEditor initial={r[id]} onSave={(v) => save(r, { [id]: v })} onCancel={close}>
                    {(v, set) => <ListSelect autoFocus list={list} value={v} onChange={set} />}
                  </CellEditor>
                ),
              },
            }
          : {},
      );

    const columns: Column[] = [
      column(
        'name',
        (r) => (
          <span className="flex min-w-0 items-center gap-2">
            <KindIcon kind={r.kind} />
            <Link
              href={customerHref(r.id)}
              className="hover:text-accent-ink truncate hover:underline"
            >
              {r.name}
            </Link>
          </span>
        ),
        { enableSorting: true, enableHiding: false, size: 260 },
      ),
      column('kind', (r) => t(`kinds.${r.kind}`), { size: 110 }),
      column('relationshipStatus', (r) => <StatusBadge status={r.relationshipStatus} />, {
        size: 140,
        ...(canEdit
          ? {
              meta: {
                edit: (r, close) => (
                  <CellEditor
                    initial={r.relationshipStatus}
                    onSave={(relationshipStatus) => save(r, { relationshipStatus })}
                    onCancel={close}
                  >
                    {(v, set) => (
                      <Select autoFocus value={v} onChange={(e) => set(e.target.value as typeof v)}>
                        {STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {t(`statuses.${s}`)}
                          </option>
                        ))}
                      </Select>
                    )}
                  </CellEditor>
                ),
              },
            }
          : {}),
      }),
      column(
        'company',
        (r) =>
          r.kind === 'person' ? (
            r.primaryCompany && <CustomerLink customer={r.primaryCompany} />
          ) : r.contactCount ? (
            <span className="text-ink-2">{t('contactCount', { count: r.contactCount })}</span>
          ) : null,
        { size: 200 },
      ),
      column('owner', (r) => <Member member={r.owner} />, {
        size: 180,
        ...(canAssign
          ? {
              meta: {
                edit: (r, close) => (
                  <CellEditor
                    initial={r.owner.id as string | null}
                    onSave={(ownerId) =>
                      ownerId && ownerId !== r.owner.id
                        ? transfer({ id: r.id, ownerId })
                        : Promise.resolve()
                    }
                    onCancel={close}
                  >
                    {(v, set) => (
                      <MemberSelect
                        aria-label={t('columns.owner')}
                        value={v}
                        selectedLabel={r.owner.name}
                        onChange={set}
                      />
                    )}
                  </CellEditor>
                ),
              },
            }
          : {}),
      }),
      column('team', (r) => r.team?.name, { size: 140 }),
      column('tags', (r) => <Tags ids={r.tagIds} />, {
        size: 200,
        ...(canEdit
          ? {
              meta: {
                edit: (r, close) => (
                  <CellEditor
                    initial={r.tagIds}
                    onSave={(tagIds) => save(r, { tagIds })}
                    onCancel={close}
                  >
                    {(v, set) => <TagSelect value={v} onChange={set} />}
                  </CellEditor>
                ),
              },
            }
          : {}),
      }),
      column(
        'lastInteractionAt',
        (r) => r.lastInteractionAt && <When iso={r.lastInteractionAt} />,
        {
          enableSorting: true,
        },
      ),
      column('nextActivityAt', (r) => r.nextActivityAt && <NextActivity iso={r.nextActivityAt} />, {
        enableSorting: true,
      }),
      column('email', (r) => r.email && <ContactLink type="email" value={r.email} />, {
        size: 220,
      }),
      column('phone', (r) => r.phone && <ContactLink type="phone" value={r.phone} record={r} />),
      listColumn('industryId', 'industry'),
      listColumn('segmentId', 'segment'),
      listColumn('sizeId', 'company_size', (r) => r.kind === 'company'),
      column('city', (r) => r.city),
      column('countryCode', (r) => r.countryCode && countryName(r.countryCode, format.locale)),
      column('createdAt', (r) => format.date(r.createdAt), { enableSorting: true }),
      column('updatedAt', (r) => <When iso={r.updatedAt} />, { enableSorting: true }),
    ];

    // Empresas y personas pueden compartir la clave: es la misma columna.
    const byKey = new Map<string, CustomFieldDto[]>();
    for (const f of customFields) byKey.set(f.key, [...(byKey.get(f.key) ?? []), f]);
    for (const [key, defs] of byKey) {
      const of = (r: CustomerRow) => defs.find((d) => d.entityType === r.kind);
      columns.push(
        column(
          `cf:${key}`,
          (r) => {
            const def = of(r);
            return def ? customValue(def, r.customFields[key], refs) : null;
          },
          canEdit
            ? {
                meta: {
                  canEdit: (r) => Boolean(of(r)),
                  edit: (r, close) => (
                    <CellEditor<unknown>
                      initial={r.customFields[key] ?? null}
                      onSave={(v) => save(r, { customFields: { [key]: v } })}
                      onCancel={close}
                    >
                      {(v, set) => (
                        <CustomFieldInput autoFocus field={of(r)!} value={v} onChange={set} />
                      )}
                    </CellEditor>
                  ),
                },
              }
            : {},
          label(defs[0]!.label),
        ),
      );
    }
    return columns;
  }, [
    t,
    label,
    format,
    lookups,
    customFields,
    customValue,
    refs,
    update,
    transfer,
    canEdit,
    canAssign,
  ]);
}
