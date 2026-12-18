import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { OpportunitiesPage } from '@/components/opportunities/list';

export async function generateMetadata() {
  return { title: (await getTranslations('nav'))('opportunities') };
}

export default function Page() {
  return (
    <Gate anyOf={['opportunities.view']}>
      <OpportunitiesPage />
    </Gate>
  );
}
