import { getTranslations } from 'next-intl/server';
import { MergePage } from '@/components/customers/merge';
import { Gate } from '@/components/gate';

export async function generateMetadata() {
  return { title: (await getTranslations('merge'))('title') };
}

export default function Page() {
  return (
    <Gate anyOf={['customers.merge']}>
      <MergePage />
    </Gate>
  );
}
