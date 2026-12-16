import { getTranslations } from 'next-intl/server';
import { CustomersPage } from '@/components/customers/list';
import { Gate } from '@/components/gate';

export async function generateMetadata() {
  return { title: (await getTranslations('nav'))('customers') };
}

export default function Page() {
  return (
    <Gate anyOf={['customers.view']}>
      <CustomersPage />
    </Gate>
  );
}
