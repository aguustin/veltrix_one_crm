import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { LeadsPage } from '@/components/leads/list';

export async function generateMetadata() {
  return { title: (await getTranslations('nav'))('leads') };
}

export default function Page() {
  return (
    <Gate anyOf={['leads.view']}>
      <LeadsPage />
    </Gate>
  );
}
