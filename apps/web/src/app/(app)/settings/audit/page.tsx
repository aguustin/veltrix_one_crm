import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { AuditPageView } from '@/components/settings/audit';

export async function generateMetadata() {
  return { title: (await getTranslations('settings'))('audit') };
}

export default function Page() {
  return (
    <Gate anyOf={['audit.view']}>
      <AuditPageView />
    </Gate>
  );
}
