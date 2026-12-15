import type { PermissionKey } from '@crm/contracts';
import { redirect } from 'next/navigation';
import { getAccess } from '@/lib/api';
import { visibleSettings } from '@/lib/navigation';

/** Entra a la primera sección que administra el usuario o, si no administra nada, a la personal. */
export default async function SettingsIndex() {
  const access = await getAccess();
  const can = (...anyOf: PermissionKey[]) =>
    Boolean(access?.ok) &&
    anyOf.some((key) => access?.ok && (access.data.permissions[key] ?? 'none') !== 'none');
  const first = visibleSettings(can).find((g) => g.id !== 'personal')?.entries[0];
  redirect(first?.href ?? '/settings/me');
}
