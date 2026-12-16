import { getTranslations } from 'next-intl/server';
import { TagsPage } from '@/components/settings/tags';
import { Gate } from '@/components/gate';

export async function generateMetadata() {
  return { title: (await getTranslations('settings'))('tags') };
}

export default function Page() {
  return (
    <Gate anyOf={['settings.lists.manage']}>
      <TagsPage />
    </Gate>
  );
}
