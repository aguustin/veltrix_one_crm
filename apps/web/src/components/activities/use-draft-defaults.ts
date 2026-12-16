'use client';

import { useMemo } from 'react';
import { useSession } from '@/components/session';
import { useLookups } from '@/lib/customers';
import { useFormat } from '@/lib/use-format';
import type { DraftDefaults } from './draft';

export function useDraftDefaults(): DraftDefaults {
  const { me } = useSession();
  const { data } = useLookups();
  const { now } = useFormat();
  const reminder = data?.defaultReminderMinutes;
  return useMemo(
    () => ({
      me: { id: me.member.id, name: me.member.displayName },
      timezone: me.effective.timezone,
      now,
      reminder,
    }),
    [me, now, reminder],
  );
}
