import { getTranslations } from 'next-intl/server';
import { ActivityTemplatesPage } from '@/components/settings/activity-templates';
import { Gate } from '@/components/gate';

export async function generateMetadata() {
  return { title: (await getTranslations('settings'))('templates') };
}

export default function Page() {
  return (
    <Gate anyOf={['settings.lists.manage']}>
      <ActivityTemplatesPage />
    </Gate>
  );
}
