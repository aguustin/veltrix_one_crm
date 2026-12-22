import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { RequirementsPage } from '@/components/settings/personalization';

export async function generateMetadata() {
  return { title: (await getTranslations('settings'))('requirements') };
}

export default function Page() {
  return (
    <Gate anyOf={['settings.fields.manage']}>
      <RequirementsPage />
    </Gate>
  );
}
