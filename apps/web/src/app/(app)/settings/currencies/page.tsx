import { getTranslations } from 'next-intl/server';
import { CurrenciesPage } from '@/components/settings/currencies';
import { Gate } from '@/components/gate';

export async function generateMetadata() {
  return { title: (await getTranslations('settings'))('currencies') };
}

export default function Page() {
  return (
    <Gate anyOf={['settings.currencies.manage']}>
      <CurrenciesPage />
    </Gate>
  );
}
