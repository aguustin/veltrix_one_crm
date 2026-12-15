import { getTranslations } from 'next-intl/server';
import { ListsPage } from '@/components/settings/lists';
import { Gate } from '@/components/gate';

export async function generateMetadata() {
  return { title: (await getTranslations('settings'))('lists') };
}

export default function Page() {
  return (
    <Gate anyOf={['settings.lists.manage']}>
      <ListsPage />
    </Gate>
  );
}
