import { getTranslations } from 'next-intl/server';
import { NotificationsPage } from '@/components/notifications/page';

export async function generateMetadata() {
  return { title: (await getTranslations('notifications'))('title') };
}

export default function Page() {
  return <NotificationsPage />;
}
