import { getTranslations } from 'next-intl/server';
import { NotificationSettingsPage } from '@/components/settings/notifications';

export async function generateMetadata() {
  return { title: (await getTranslations('settings'))('notifications') };
}

export default function Page() {
  return <NotificationSettingsPage scope="me" />;
}
