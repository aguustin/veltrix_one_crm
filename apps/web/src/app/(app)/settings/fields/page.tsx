import { getTranslations } from 'next-intl/server';
import { FieldsPage } from '@/components/settings/fields';
import { Gate } from '@/components/gate';

export async function generateMetadata() {
  return { title: (await getTranslations('settings'))('fields') };
}

export default function Page() {
  return (
    <Gate anyOf={['settings.fields.manage']}>
      <FieldsPage />
    </Gate>
  );
}
