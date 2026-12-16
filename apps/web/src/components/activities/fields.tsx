'use client';

import type { CustomerDto } from '@crm/contracts';
import { Avatar, Combobox, cn } from '@crm/ui';
import { useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { KindIcon } from '@/components/customers/bits';
import { CustomerSelect } from '@/components/customers/pickers';
import { api } from '@/lib/client-api';
import { knownNames, useCustomerSearch, useDirectory } from '@/lib/customers';
import { useDebounced } from '@/lib/use-debounced';
import { linksOf, type NamedRecord, type ParticipantDraft } from './draft';

function Chips({
  items,
  onRemove,
}: {
  items: { key: string; name: string }[];
  onRemove: (key: string) => void;
}) {
  const t = useTranslations('ui');
  if (items.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1.5">
      {items.map((x) => (
        <li
          key={x.key}
          className="bg-muted inline-flex h-7 max-w-full items-center gap-1 rounded-sm pl-2 text-sm"
        >
          <span className="truncate">{x.name}</span>
          <button
            type="button"
            aria-label={`${t('remove')}: ${x.name}`}
            onClick={() => onRemove(x.key)}
            className="text-ink-3 hover:text-ink grid size-7 shrink-0 place-items-center rounded-sm"
          >
            <X size={14} aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Registros vinculados. El primero es el principal. */
export function RecordsField({
  value,
  onChange,
}: {
  value: NamedRecord[];
  onChange: (value: NamedRecord[]) => void;
}) {
  const t = useTranslations('activities');
  const client = useQueryClient();
  const add = async (id: string) => {
    const found = { id, name: knownNames.get(id) ?? '…' };
    onChange([...value, found]);
    // Con una persona se vincula también su empresa. Si no se puede leer, queda sólo la persona.
    const customer = await client
      .fetchQuery({
        queryKey: ['customer', id],
        queryFn: () => api<CustomerDto>(`customers/${id}`),
        staleTime: 30_000,
      })
      .catch(() => null);
    if (!customer) return;
    const all = [...value, ...linksOf(customer)];
    onChange(all.filter((x, i) => all.findIndex((y) => y.id === x.id) === i));
  };
  return (
    <div className={cn('flex flex-col', value.length > 0 && 'gap-1.5')}>
      <Chips
        items={value.map((x) => ({ key: x.id, name: x.name }))}
        onRemove={(id) => onChange(value.filter((x) => x.id !== id))}
      />
      <CustomerSelect
        value={null}
        exclude={value.map((x) => x.id)}
        placeholder={t(value.length > 0 ? 'addRecord' : 'searchRecord')}
        onChange={(id) => id && void add(id)}
      />
    </div>
  );
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Personas del equipo, contactos o un correo suelto. */
export function ParticipantsField({
  value,
  onChange,
}: {
  value: ParticipantDraft[];
  onChange: (value: ParticipantDraft[]) => void;
}) {
  const t = useTranslations('activities');
  const [query, setQuery] = useState('');
  const search = useDebounced(query.trim());
  const members = useDirectory(search);
  const people = useCustomerSearch(search, 'person');
  const taken = new Set(value.map((p) => p.input.memberId ?? p.input.personId ?? p.input.email));
  const add = (p: ParticipantDraft) => onChange([...value, p]);
  const memberOptions = (members.data ?? []).map((m) => ({
    value: `m:${m.id}`,
    label: m.name,
    hint: t('teamMember'),
    icon: <Avatar name={m.name} src={m.avatarUrl} size={20} />,
  }));
  const peopleOptions = (search.length >= 2 ? (people.data ?? []) : []).map((r) => ({
    value: `p:${r.id}`,
    label: r.title,
    ...(r.subtitle ? { hint: r.subtitle } : {}),
    icon: <KindIcon kind="person" />,
  }));
  const isEmail = EMAIL.test(query.trim());
  return (
    <div className={cn('flex flex-col', value.length > 0 && 'gap-1.5')}>
      <Chips items={value} onRemove={(key) => onChange(value.filter((p) => p.key !== key))} />
      <Combobox
        value={null}
        placeholder={t('addParticipant')}
        options={[...memberOptions, ...peopleOptions].filter((o) => !taken.has(o.value.slice(2)))}
        onSearch={setQuery}
        loading={members.isPending}
        onChange={(picked) => {
          const option = [...memberOptions, ...peopleOptions].find((o) => o.value === picked);
          if (!option) return;
          const id = option.value.slice(2);
          add({
            key: id,
            name: option.label,
            input: option.value.startsWith('m:') ? { memberId: id } : { personId: id },
          });
        }}
        {...(isEmail
          ? {
              onCreate: (email: string) => {
                if (!taken.has(email)) add({ key: email, name: email, input: { email } });
              },
              createLabel: (email: string) => t('addEmail', { email }),
            }
          : {})}
      />
    </div>
  );
}
