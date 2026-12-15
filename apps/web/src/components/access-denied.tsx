import { ErrorCode } from '@crm/contracts';
import { getTranslations } from 'next-intl/server';
import { LogoutButton } from './logout-button';
import { Standalone } from './standalone';

const MESSAGE_KEY: Partial<Record<string, string>> = {
  [ErrorCode.productNotEnabled]: 'access.productNotEnabled',
  [ErrorCode.organizationSuspended]: 'access.organizationSuspended',
  [ErrorCode.organizationUnavailable]: 'access.organizationUnavailable',
  [ErrorCode.crmAccessRequired]: 'access.crmAccessRequired',
  [ErrorCode.platformUnavailable]: 'errors.platformUnavailable',
};

/** Pantalla para los rechazos de acceso que resuelve la plataforma (C02–C04). */
export async function AccessDenied({ code, requestId }: { code?: string; requestId?: string }) {
  const t = await getTranslations();
  const isOutage = code === ErrorCode.platformUnavailable || !code;
  const key = code ? (MESSAGE_KEY[code] ?? 'access.generic') : 'errors.generic';
  return (
    <Standalone brand={t('app.shortName')}>
      <div role="alert">
        <h1 className="text-lg font-semibold">
          {isOutage ? t('errors.title') : t('access.title')}
        </h1>
        <p className="text-ink-2 mt-2">{t(key)}</p>
        {isOutage ? null : <p className="text-ink-2 mt-2">{t('access.contactAdmin')}</p>}
        {requestId ? (
          <p className="text-ink-3 mt-2 text-xs">{t('errors.reference', { requestId })}</p>
        ) : null}
      </div>
      <div className="mt-6">
        <LogoutButton />
      </div>
    </Standalone>
  );
}
