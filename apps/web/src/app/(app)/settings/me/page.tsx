import { getTranslations } from 'next-intl/server';
import { PreferencesPage } from '@/components/settings/preferences';

export async function generateMetadata() {
  return { title: (await getTranslations('settings'))('me') };
}

export default function Page() {
  return <PreferencesPage />;
}
