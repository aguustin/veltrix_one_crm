import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { CommunicationPage } from '@/components/communication/list';

export async function generateMetadata() {
  return { title: (await getTranslations('nav'))('communication') };
}

export default function Page() {
  return (
    <Gate anyOf={['communication.view']}>
      <CommunicationPage />
    </Gate>
  );
}
