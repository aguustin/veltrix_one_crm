import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { ServiceDetail } from '@/components/renewals/detail';

export async function generateMetadata() {
  return { title: (await getTranslations('nav'))('renewals') };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Gate anyOf={['services.view']}>
      <ServiceDetail key={id} id={id} />
    </Gate>
  );
}
