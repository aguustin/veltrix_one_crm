import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { LeadDetail } from '@/components/leads/detail';

export async function generateMetadata() {
  return { title: (await getTranslations('nav'))('leads') };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Gate anyOf={['leads.view']}>
      <LeadDetail key={id} id={id} />
    </Gate>
  );
}
