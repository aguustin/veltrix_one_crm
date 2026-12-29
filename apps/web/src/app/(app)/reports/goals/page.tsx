import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { GoalsPage } from '@/components/goals/list';

export async function generateMetadata() {
  return { title: (await getTranslations('goals'))('title') };
}

export default function Page() {
  return (
    <Gate anyOf={['goals.view']}>
      <GoalsPage />
    </Gate>
  );
}
