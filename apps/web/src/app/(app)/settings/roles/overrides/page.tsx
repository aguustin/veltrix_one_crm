import { getTranslations } from 'next-intl/server';
import { OverridesPage } from '@/components/settings/overrides';
import { Gate } from '@/components/gate';

export async function generateMetadata() {
  return { title: (await getTranslations('settings'))('overrides') };
}

export default function Page() {
  return (
    <Gate anyOf={['roles.manage']}>
      <OverridesPage />
    </Gate>
  );
}
