import { getTranslations } from 'next-intl/server';
import { NotificationSettingsPage } from '@/components/settings/notifications';
import { Gate } from '@/components/gate';

export async function generateMetadata() {
  return { title: (await getTranslations('settings'))('orgNotifications') };
}

export default function Page() {
  return (
    <Gate anyOf={['settings.organization.manage']}>
      <NotificationSettingsPage scope="organization" />
    </Gate>
  );
}
