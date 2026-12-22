import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { RenewalSettingsPage } from '@/components/settings/renewals';

export async function generateMetadata() {
  return { title: (await getTranslations('settings'))('renewals') };
}

export default function Page() {
  return (
    <Gate anyOf={['settings.renewals.manage']}>
      <RenewalSettingsPage />
    </Gate>
  );
}
