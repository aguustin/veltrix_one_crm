import { getTranslations } from 'next-intl/server';
import { AutomationsPage } from '@/components/automations/list';
import { Gate } from '@/components/gate';

export async function generateMetadata() {
  return { title: (await getTranslations('nav'))('automations') };
}

export default function Page() {
  return (
    <Gate anyOf={['automations.view']}>
      <AutomationsPage />
    </Gate>
  );
}
