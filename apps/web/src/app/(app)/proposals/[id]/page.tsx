import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { ProposalDetail } from '@/components/proposals/detail';

export async function generateMetadata() {
  return { title: (await getTranslations('nav'))('proposals') };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Gate anyOf={['proposals.view']}>
      <ProposalDetail key={id} id={id} />
    </Gate>
  );
}
