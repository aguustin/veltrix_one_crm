import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { ProposalEditor } from '@/components/proposals/editor';

export async function generateMetadata() {
  return { title: (await getTranslations('proposals'))('editor.title') };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Gate anyOf={['proposals.edit']}>
      <ProposalEditor key={id} id={id} />
    </Gate>
  );
}
