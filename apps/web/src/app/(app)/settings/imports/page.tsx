import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { ImportsPage } from '@/components/imports/list';

export async function generateMetadata() {
  return { title: (await getTranslations('exchange.import'))('title') };
}

export default function Page() {
  return (
    <Gate anyOf={['customers.import', 'leads.import', 'opportunities.import', 'activities.import']}>
      <ImportsPage />
    </Gate>
  );
}
