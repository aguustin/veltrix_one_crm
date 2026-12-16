import { getTranslations } from 'next-intl/server';
import { DuplicatesPage } from '@/components/customers/duplicates';
import { Gate } from '@/components/gate';

export async function generateMetadata() {
  return { title: (await getTranslations('duplicates'))('title') };
}

export default function Page() {
  return (
    <Gate anyOf={['customers.merge']}>
      <DuplicatesPage />
    </Gate>
  );
}
