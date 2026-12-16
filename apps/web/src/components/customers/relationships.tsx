'use client';

import {
  CreateCustomerSchema,
  LinkCustomerSchema,
  UpdateRelationshipSchema,
  type CustomerDto,
  type RelationshipDto,
} from '@crm/contracts';
import {
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Field,
  IconButton,
  Input,
  Menu,
  MenuItem,
  MenuSeparator,
  Select,
  Skeleton,
  toast,
} from '@crm/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Building2,
  Ellipsis,
  Link2,
  ListPlus,
  Pencil,
  Star,
  Unlink,
  UserPlus,
  UsersRound,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { refreshCustomers } from '@/lib/customers';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { ListValueName } from './attributes';
import { ContactLink, CustomerLink } from './bits';
import { CreateCustomerDialog } from './create';
import { CustomerSelect, ListMultiSelect } from './pickers';

type Items = { items: RelationshipDto[] };

export const useRelationships = (customerId: string) =>
  useQuery({
    queryKey: ['customer', customerId, 'relationships'],
    queryFn: () => api<Items>(`customers/${customerId}/relationships`),
    select: (d) => d.items,
  });

/** Pestaña Contactos (de una empresa) o Empresas (de una persona). */
export function Relationships({ customer }: { customer: CustomerDto }) {
  const t = useTranslations('relationships');
  const common = useTranslations('common');
  const client = useQueryClient();
  const { can } = useSession();
  const { showError } = useErrors();
  const relationships = useRelationships(customer.id);
  const isCompany = customer.kind === 'company';
  const [dialog, setDialog] = useState<'link' | 'create' | 'several' | null>(null);
  const [editing, setEditing] = useState<RelationshipDto | null>(null);
  const [removing, setRemoving] = useState<RelationshipDto | null>(null);
  const refresh = () => refreshCustomers(client, customer.id);
  const editable = customer.can.edit;
  const canCreate = can('customers.create');

  const primary = useMutation({
    mutationFn: (r: RelationshipDto) =>
      api(`customers/${customer.id}/relationships/${r.id}`, {
        method: 'PATCH',
        body: {
          version: r.version,
          ...(isCompany ? { isPrimaryContact: true } : { isPrimaryCompany: true }),
        },
      }),
    onError: showError,
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: (r: RelationshipDto) =>
      api(`customers/${customer.id}/relationships/${r.id}`, { method: 'DELETE' }),
    onSuccess: () => toast({ title: t('removed') }),
    onError: showError,
    onSettled: () => {
      setRemoving(null);
      void refresh();
    },
  });

  if (relationships.error)
    return <LoadError error={relationships.error} retry={relationships.refetch} />;
  const items = relationships.data ?? [];
  const current = items.filter((r) => r.status === 'current');
  const former = items.filter((r) => r.status === 'former');

  const actions = editable ? (
    <div className="flex flex-wrap gap-2">
      <Button icon={Link2} onClick={() => setDialog('link')}>
        {t(isCompany ? 'linkPerson' : 'linkCompany')}
      </Button>
      {isCompany && canCreate ? (
        <>
          <Button icon={ListPlus} onClick={() => setDialog('several')}>
            {t('addSeveral')}
          </Button>
          <Button variant="primary" icon={UserPlus} onClick={() => setDialog('create')}>
            {t('createContact')}
          </Button>
        </>
      ) : null}
    </div>
  ) : null;

  const list = (rows: RelationshipDto[]) => (
    <ul className="border-line-strong divide-line divide-y rounded-md border">
      {rows.map((r) => (
        <li key={r.id} className="flex items-start gap-3 px-3 py-2.5 text-sm">
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-2">
              <span className="font-medium">
                <CustomerLink customer={r.party} icon />
              </span>
              {(isCompany ? r.isPrimaryContact : r.isPrimaryCompany) ? (
                <Badge tone="accent">{t('primary')}</Badge>
              ) : null}
              {r.roleIds.map((id) => (
                <Badge key={id}>
                  <ListValueName list="contact_role" id={id} />
                </Badge>
              ))}
            </p>
            <p className="text-ink-2">{[r.jobTitle, r.department].filter(Boolean).join(' · ')}</p>
            <p className="text-ink-2 flex flex-wrap gap-x-3">
              {r.email ? <ContactLink type="email" value={r.email} /> : null}
              {r.phone ? <ContactLink type="phone" value={r.phone} record={r.party} /> : null}
              <Period relationship={r} />
            </p>
          </div>
          {editable ? (
            <Menu
              trigger={
                <IconButton
                  icon={Ellipsis}
                  size="sm"
                  label={common('moreActions', { name: r.party.name })}
                  tooltip={false}
                />
              }
            >
              {r.status === 'current' && !(isCompany ? r.isPrimaryContact : r.isPrimaryCompany) ? (
                <MenuItem icon={Star} onSelect={() => primary.mutate(r)}>
                  {t('makePrimary')}
                </MenuItem>
              ) : null}
              <MenuItem icon={Pencil} onSelect={() => setEditing(r)}>
                {common('edit')}
              </MenuItem>
              <MenuSeparator />
              <MenuItem icon={Unlink} danger onSelect={() => setRemoving(r)}>
                {t('unlink')}
              </MenuItem>
            </Menu>
          ) : null}
        </li>
      ))}
    </ul>
  );

  return (
    <div className="flex flex-col gap-4">
      {relationships.isPending ? (
        <Skeleton className="w-2/3" />
      ) : items.length === 0 ? (
        <EmptyState
          icon={isCompany ? UsersRound : Building2}
          title={t(isCompany ? 'emptyContacts' : 'emptyCompanies')}
          description={t(isCompany ? 'emptyContactsBody' : 'emptyCompaniesBody')}
          actions={actions}
        />
      ) : (
        <>
          {actions}
          {current.length > 0 ? list(current) : null}
          {former.length > 0 ? (
            <section>
              <h3 className="text-ink-2 mb-2 text-sm font-semibold">{t('former')}</h3>
              {list(former)}
            </section>
          ) : null}
        </>
      )}
      {dialog === 'create' ? (
        <CreateCustomerDialog
          kind="person"
          company={{ id: customer.id, name: customer.name }}
          onClose={() => setDialog(null)}
          onCreated={() => void refresh()}
        />
      ) : null}
      {dialog === 'several' ? (
        <SeveralDialog company={customer} onClose={() => setDialog(null)} onSaved={refresh} />
      ) : null}
      {dialog === 'link' || editing ? (
        <RelationshipDialog
          customer={customer}
          relationship={editing}
          linked={items.map((r) => r.party.id)}
          onClose={() => {
            setDialog(null);
            setEditing(null);
          }}
          onSaved={refresh}
        />
      ) : null}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={t('unlinkTitle', { name: removing?.party.name ?? '' })}
        description={t('unlinkBody')}
        confirmLabel={t('unlink')}
        danger
        loading={remove.isPending}
        onConfirm={() => removing && remove.mutate(removing)}
      />
    </div>
  );
}

function Period({ relationship: r }: { relationship: RelationshipDto }) {
  const t = useTranslations('relationships');
  const format = useFormat();
  const from = r.startDate && format.day(r.startDate);
  const to = r.endDate && format.day(r.endDate);
  if (!from && !to) return null;
  return (
    <span className="text-ink-3">
      {from && to
        ? t('period', { from, to })
        : from
          ? t('since', { from })
          : t('until', { to: to ?? '' })}
    </span>
  );
}

/** Vincula un registro existente o edita el vínculo. */
function RelationshipDialog({
  customer,
  relationship,
  linked,
  onClose,
  onSaved,
}: {
  customer: CustomerDto;
  relationship: RelationshipDto | null;
  linked: string[];
  onClose: () => void;
  onSaved: () => Promise<unknown>;
}) {
  const t = useTranslations();
  const isCompany = customer.kind === 'company';
  const initial = {
    partyId: relationship?.party.id ?? null,
    jobTitle: relationship?.jobTitle ?? '',
    department: relationship?.department ?? '',
    roleIds: relationship?.roleIds ?? [],
    primary: Boolean(isCompany ? relationship?.isPrimaryContact : relationship?.isPrimaryCompany),
    status: relationship?.status ?? 'current',
    startDate: relationship?.startDate ?? '',
    endDate: relationship?.endDate ?? '',
  };
  const [draft, setDraft] = useState(initial);
  const set = (patch: Partial<typeof draft>) => setDraft((d) => ({ ...d, ...patch }));
  const { errorOf, check, fromApi } = useFormErrors();
  const save = useMutation({
    mutationFn: (body: object) =>
      relationship
        ? api(`customers/${customer.id}/relationships/${relationship.id}`, {
            method: 'PATCH',
            body,
          })
        : api(`customers/${customer.id}/relationships`, { method: 'POST', body }),
    onSuccess: async () => {
      await onSaved();
      toast({ title: t(relationship ? 'common.saved' : 'relationships.linked') });
      onClose();
    },
    onError: fromApi,
  });
  const submit = () => {
    const { partyId, primary, startDate, endDate, ...rest } = draft;
    const fields = {
      ...rest,
      ...(isCompany ? { isPrimaryContact: primary } : { isPrimaryCompany: primary }),
      startDate: startDate || null,
      endDate: endDate || null,
    };
    const body = relationship
      ? check(UpdateRelationshipSchema, { ...fields, version: relationship.version })
      : check(LinkCustomerSchema, { ...fields, partyId: partyId ?? undefined });
    if (body) save.mutate(body);
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      dirty={JSON.stringify(draft) !== JSON.stringify(initial) && !save.isSuccess}
      title={
        relationship
          ? t('relationships.editTitle', { name: relationship.party.name })
          : t(isCompany ? 'relationships.linkPerson' : 'relationships.linkCompany')
      }
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button type="submit" form="relationship" variant="primary" loading={save.isPending}>
            {t(relationship ? 'common.save' : 'relationships.link')}
          </Button>
        </>
      }
    >
      <form
        id="relationship"
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {relationship ? null : (
          <Field
            label={t(isCompany ? 'customers.kinds.person' : 'customers.kinds.company')}
            required
            error={errorOf('partyId')}
          >
            <CustomerSelect
              kind={isCompany ? 'person' : 'company'}
              creatable
              exclude={linked}
              value={draft.partyId}
              onChange={(partyId) => set({ partyId })}
            />
          </Field>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('customers.fields.jobTitle')} error={errorOf('jobTitle')}>
            <Input value={draft.jobTitle} onChange={(e) => set({ jobTitle: e.target.value })} />
          </Field>
          <Field label={t('relationships.department')} error={errorOf('department')}>
            <Input value={draft.department} onChange={(e) => set({ department: e.target.value })} />
          </Field>
        </div>
        <Field label={t('customers.fields.roles')}>
          <ListMultiSelect
            list="contact_role"
            value={draft.roleIds}
            onChange={(roleIds) => set({ roleIds })}
          />
        </Field>
        <Field label={t('common.status')}>
          <Select
            value={draft.status}
            onChange={(e) => set({ status: e.target.value as typeof draft.status })}
          >
            <option value="current">{t('relationships.currentOption')}</option>
            <option value="former">{t('relationships.formerOption')}</option>
          </Select>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('relationships.startDate')} error={errorOf('startDate')}>
            <Input
              type="date"
              value={draft.startDate}
              onChange={(e) => set({ startDate: e.target.value })}
            />
          </Field>
          <Field label={t('relationships.endDate')} error={errorOf('endDate')}>
            <Input
              type="date"
              value={draft.endDate}
              onChange={(e) => set({ endDate: e.target.value })}
            />
          </Field>
        </div>
        {draft.status === 'current' ? (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={draft.primary}
              onCheckedChange={(v) => set({ primary: v === true })}
            />
            {t(isCompany ? 'relationships.primaryContact' : 'relationships.primaryCompany')}
          </label>
        ) : null}
      </form>
    </Dialog>
  );
}

interface SeveralRow {
  key: number;
  name: string;
  email: string;
  jobTitle: string;
  error?: string;
}
const emptyRow = (key: number): SeveralRow => ({ key, name: '', email: '', jobTitle: '' });

/** Alta rápida de varios contactos (F02): nombre, correo y cargo por fila. */
function SeveralDialog({
  company,
  onClose,
  onSaved,
}: {
  company: CustomerDto;
  onClose: () => void;
  onSaved: () => Promise<unknown>;
}) {
  const t = useTranslations();
  const { message } = useErrors();
  const { check } = useFormErrors();
  const [rows, setRows] = useState<SeveralRow[]>([emptyRow(0), emptyRow(1), emptyRow(2)]);
  const filled = rows.filter((r) => r.name.trim() || r.email.trim());
  const change = (key: number, patch: Partial<SeveralRow>) =>
    setRows((all) => {
      const next = all.map((r) => (r.key === key ? { ...r, ...patch, error: undefined } : r));
      const last = next.at(-1);
      // Siempre queda una fila libre al final.
      return last && (last.name || last.email) ? [...next, emptyRow(last.key + 1)] : next;
    });

  const save = useMutation({
    mutationFn: async () => {
      const failed: SeveralRow[] = [];
      let done = 0;
      for (const row of filled) {
        const [firstName = '', ...rest] = row.name.trim().split(/\s+/);
        const body = check(CreateCustomerSchema, {
          kind: 'person',
          firstName,
          lastName: rest.join(' ') || undefined,
          jobTitle: row.jobTitle.trim() || undefined,
          contactPoints: row.email.trim()
            ? [{ type: 'email', value: row.email.trim(), isPrimary: true }]
            : [],
          link: { partyId: company.id, jobTitle: row.jobTitle.trim() || undefined },
        });
        if (!body) {
          failed.push({
            ...row,
            error: t(firstName ? 'validation.invalid_email' : 'relationships.nameRequired'),
          });
          continue;
        }
        try {
          await api('customers', { method: 'POST', body });
          done += 1;
        } catch (error) {
          failed.push({ ...row, error: message(error) });
        }
      }
      return { failed, done };
    },
    onSuccess: async ({ failed, done }) => {
      await onSaved();
      if (done > 0) toast({ title: t('relationships.severalAdded', { count: done }) });
      // Las filas con problemas quedan para corregirlas.
      if (failed.length === 0) onClose();
      else setRows([...failed, emptyRow(Math.max(...failed.map((r) => r.key)) + 1)]);
    },
  });

  return (
    <Dialog
      open
      size="wizard"
      onOpenChange={(open) => !open && onClose()}
      title={t('relationships.severalTitle', { name: company.name })}
      dirty={filled.length > 0 && !save.isSuccess}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={filled.length === 0}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t('relationships.severalAction', { count: filled.length })}
          </Button>
        </>
      }
    >
      <ul className="flex flex-col gap-2">
        {rows.map((r, i) => (
          <li key={r.key}>
            <div className="grid gap-2 sm:grid-cols-3">
              {(['name', 'email', 'jobTitle'] as const).map((f) => (
                <Input
                  key={f}
                  autoFocus={i === 0 && f === 'name'}
                  type={f === 'email' ? 'email' : 'text'}
                  aria-label={t('relationships.rowField', {
                    field: t(`customers.fields.${f}`),
                    number: i + 1,
                  })}
                  placeholder={t(`customers.fields.${f}`)}
                  disabled={save.isPending}
                  value={r[f]}
                  onChange={(e) => change(r.key, { [f]: e.target.value })}
                />
              ))}
            </div>
            {r.error ? (
              <p role="alert" className="text-danger mt-1 text-xs">
                {r.error}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
