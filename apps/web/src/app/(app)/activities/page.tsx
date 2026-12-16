import { getTranslations } from 'next-intl/server';
import { ActivitiesPage } from '@/components/activities/page';
import { Gate } from '@/components/gate';

export async function generateMetadata() {
  return { title: (await getTranslations('nav'))('activities') };
}

export default function Page() {
  return (
    <Gate anyOf={['activities.view']}>
      <ActivitiesPage />
    </Gate>
  );
}
