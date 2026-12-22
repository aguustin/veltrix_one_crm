import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { NewImport } from '@/components/imports/new';

export async function generateMetadata() {
  return { title: (await getTranslations('exchange.import'))('newTitle') };
}

export default function Page() {
  return (
    <Gate anyOf={['customers.import', 'leads.import', 'opportunities.import', 'activities.import']}>
      <NewImport />
    </Gate>
  );
}
