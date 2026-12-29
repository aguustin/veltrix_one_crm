import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { IntegrationsPage } from '@/components/settings/integrations';

export async function generateMetadata() {
  return { title: (await getTranslations('settings'))('integrations') };
}

export default function Page() {
  return (
    <Gate anyOf={['settings.integrations.manage']}>
      <IntegrationsPage />
    </Gate>
  );
}
