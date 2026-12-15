'use client';

import { Combobox } from '@crm/ui';
import { useState } from 'react';
import { useMembers } from '@/lib/queries';
import { useDebounced } from '@/lib/use-debounced';

export interface PickedMember {
  id: string;
  displayName: string;
}

/** Elige un usuario del CRM buscando en el servidor. */
export function MemberPicker({
  value,
  selectedLabel,
  exclude = [],
  placeholder,
  onChange,
  'aria-label': ariaLabel,
}: {
  value: string | null;
  selectedLabel?: string;
  exclude?: string[];
  placeholder?: string;
  onChange: (member: PickedMember) => void;
  'aria-label'?: string;
}) {
  const [query, setQuery] = useState('');
  const members = useMembers({ q: useDebounced(query.trim()), filter: 'active' });
  const items = (members.data?.pages.flatMap((p) => p.items) ?? []).filter(
    (m) => !exclude.includes(m.id),
  );
  return (
    <Combobox
      aria-label={ariaLabel}
      options={items.map((m) => ({ value: m.id, label: m.displayName, hint: m.email }))}
      value={value}
      selectedLabel={selectedLabel}
      placeholder={placeholder}
      onSearch={setQuery}
      loading={members.isPending}
      onChange={(id) => {
        const member = items.find((m) => m.id === id);
        if (member) onChange({ id: member.id, displayName: member.displayName });
      }}
    />
  );
}
