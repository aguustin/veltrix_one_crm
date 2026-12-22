import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { ImportDetail } from '@/components/imports/detail';

export async function generateMetadata() {
  return { title: (await getTranslations('exchange.import'))('title') };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Gate anyOf={['customers.import', 'leads.import', 'opportunities.import', 'activities.import']}>
      <ImportDetail id={id} />
    </Gate>
  );
}
