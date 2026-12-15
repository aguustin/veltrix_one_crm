import { buttonClass } from '@crm/ui';
import { cookies } from 'next/headers';
import { getTranslations } from 'next-intl/server';
import { CSRF_COOKIE } from '@/lib/cookies';

/** Formulario POST con token CSRF: el cierre de sesión nunca se dispara con un GET. */
export async function LogoutButton() {
  const t = await getTranslations('user');
  const csrf = (await cookies()).get(CSRF_COOKIE)?.value ?? '';
  return (
    <form method="post" action="/auth/logout">
      <input type="hidden" name="csrf" value={csrf} />
      <button type="submit" className={buttonClass()}>
        {t('logout')}
      </button>
    </form>
  );
}
