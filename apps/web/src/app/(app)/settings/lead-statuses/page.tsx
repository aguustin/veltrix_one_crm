import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { LeadStatusesPage } from '@/components/settings/lead-statuses';

export async function generateMetadata() {
  return { title: (await getTranslations('settings'))('leadStatuses') };
}

export default function Page() {
  return (
    <Gate anyOf={['settings.lists.manage']}>
      <LeadStatusesPage />
    </Gate>
  );
}
