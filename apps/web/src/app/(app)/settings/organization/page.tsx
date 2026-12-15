import { getTranslations } from 'next-intl/server';
import { OrganizationSettingsPage } from '@/components/settings/organization';
import { Gate } from '@/components/gate';

export async function generateMetadata() {
  return { title: (await getTranslations('settings'))('organization') };
}

export default function Page() {
  return (
    <Gate anyOf={['settings.organization.manage']}>
      <OrganizationSettingsPage />
    </Gate>
  );
}
