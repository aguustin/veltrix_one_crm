import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { GoalDetailPage } from '@/components/goals/detail';

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata() {
  return { title: (await getTranslations('goals'))('title') };
}

export default async function Page({ params }: Props) {
  const { id } = await params;
  return (
    <Gate anyOf={['goals.view']}>
      <GoalDetailPage id={id} />
    </Gate>
  );
}
