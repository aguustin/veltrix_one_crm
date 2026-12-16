import { getTranslations } from 'next-intl/server';
import { ActivityDetailPage } from '@/components/activities/detail-page';
import { Gate } from '@/components/gate';

export async function generateMetadata() {
  return { title: (await getTranslations('nav'))('activities') };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Gate anyOf={['activities.view']}>
      <ActivityDetailPage key={id} id={id} />
    </Gate>
  );
}
