import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { RenewalsPage } from '@/components/renewals/list';

export async function generateMetadata() {
  return { title: (await getTranslations('nav'))('renewals') };
}

export default function Page() {
  return (
    <Gate anyOf={['services.view']}>
      <RenewalsPage />
    </Gate>
  );
}
