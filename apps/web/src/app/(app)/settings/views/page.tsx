import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { SharedViewsPage } from '@/components/settings/personalization';

export async function generateMetadata() {
  return { title: (await getTranslations('settings'))('sharedViews') };
}

export default function Page() {
  return (
    <Gate anyOf={['settings.views.manage']}>
      <SharedViewsPage />
    </Gate>
  );
}
