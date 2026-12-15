import type { PermissionKey } from '@crm/contracts';
import { EmptyState } from '@crm/ui';
import { Lock } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { getAccess } from '@/lib/api';

/**
 * Muestra la página sólo a quien tiene alguno de los permisos. Es una ayuda de interfaz: los datos
 * los protege la API.
 */
export async function Gate({ anyOf, children }: { anyOf: PermissionKey[]; children: ReactNode }) {
  const access = await getAccess();
  if (access?.ok && anyOf.some((key) => (access.data.permissions[key] ?? 'none') !== 'none'))
    return <>{children}</>;
  const t = await getTranslations('access');
  return (
    <EmptyState icon={Lock} title={t('noPermissionTitle')} description={t('noPermissionBody')} />
  );
}
