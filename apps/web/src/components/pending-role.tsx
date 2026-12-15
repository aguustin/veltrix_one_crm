import type { MyPermissions } from '@crm/contracts';
import { getTranslations } from 'next-intl/server';
import { AwaitRole } from './await-role';
import { LogoutButton } from './logout-button';
import { RecoverAdminButton } from './recover-admin';
import { Standalone } from './standalone';

/** Con acceso al CRM pero sin rol: no hay nada que mostrar hasta que se lo asignen. */
export async function PendingRole({
  organization,
  access,
}: {
  organization: string;
  access: MyPermissions;
}) {
  const t = await getTranslations();
  return (
    <Standalone brand={t('app.shortName')}>
      <AwaitRole />
      <h1 className="text-lg font-semibold">{t('access.pendingTitle')}</h1>
      <p className="text-ink-2 mt-2">{t('access.pendingBody', { organization })}</p>
      {access.canRecoverAdmin ? <p className="text-ink-2 mt-3">{t('access.recoverBody')}</p> : null}
      <div className="mt-6 flex flex-wrap gap-2">
        {access.canRecoverAdmin ? <RecoverAdminButton /> : null}
        <LogoutButton />
      </div>
    </Standalone>
  );
}
