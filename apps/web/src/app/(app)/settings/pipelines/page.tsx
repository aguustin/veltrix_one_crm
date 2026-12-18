import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { PipelinesPage } from '@/components/settings/pipelines';

export async function generateMetadata() {
  return { title: (await getTranslations('settings'))('pipelines') };
}

export default function Page() {
  return (
    <Gate anyOf={['settings.pipelines.manage']}>
      <PipelinesPage />
    </Gate>
  );
}
