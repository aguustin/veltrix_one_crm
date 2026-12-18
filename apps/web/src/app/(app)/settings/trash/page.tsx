import { getTranslations } from 'next-intl/server';
import { TrashPage } from '@/components/settings/trash';
import { Gate } from '@/components/gate';

export async function generateMetadata() {
  return { title: (await getTranslations('settings'))('trash') };
}

export default function Page() {
  return (
    <Gate anyOf={['customers.delete', 'leads.delete', 'opportunities.delete', 'proposals.delete']}>
      <TrashPage />
    </Gate>
  );
}
