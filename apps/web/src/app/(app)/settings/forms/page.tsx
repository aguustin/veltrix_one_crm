import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { FormsPage } from '@/components/settings/personalization';

export async function generateMetadata() {
  return { title: (await getTranslations('settings'))('forms') };
}

export default function Page() {
  return (
    <Gate anyOf={['settings.fields.manage']}>
      <FormsPage />
    </Gate>
  );
}
