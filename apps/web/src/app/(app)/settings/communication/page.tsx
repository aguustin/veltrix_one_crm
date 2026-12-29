import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { CommunicationSettingsPage } from '@/components/settings/communication';

export async function generateMetadata() {
  return { title: (await getTranslations('settings'))('communication') };
}

export default function Page() {
  return (
    <Gate anyOf={['settings.communication.manage']}>
      <CommunicationSettingsPage />
    </Gate>
  );
}
