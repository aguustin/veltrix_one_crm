import { getTranslations } from 'next-intl/server';
import { CustomerDetail } from '@/components/customers/detail';
import { Gate } from '@/components/gate';

export async function generateMetadata() {
  return { title: (await getTranslations('nav'))('customers') };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Gate anyOf={['customers.view']}>
      <CustomerDetail key={id} id={id} />
    </Gate>
  );
}
