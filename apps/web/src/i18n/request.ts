import { messages, resolveLocale } from '@crm/i18n';
import { headers } from 'next/headers';
import { getRequestConfig } from 'next-intl/server';
import { getMe } from '@/lib/api';

/**
 * Idioma de interfaz sin prefijo en la URL: preferencia efectiva del usuario (resuelta por la API:
 * preferencia → directorio → organización) y, sin sesión, Accept-Language.
 */
export default getRequestConfig(async () => {
  const me = await getMe();
  const effective = me?.ok ? me.data.effective : null;
  const locale = effective?.locale ?? resolveLocale((await headers()).get('accept-language'));
  return { locale, messages: messages[locale], timeZone: effective?.timezone ?? 'UTC' };
});
