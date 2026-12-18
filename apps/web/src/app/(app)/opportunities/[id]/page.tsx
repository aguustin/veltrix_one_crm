import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { OpportunityDetail } from '@/components/opportunities/detail';

export async function generateMetadata() {
  return { title: (await getTranslations('nav'))('opportunities') };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Gate anyOf={['opportunities.view']}>
      <OpportunityDetail key={id} id={id} />
    </Gate>
  );
}
