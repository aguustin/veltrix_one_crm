import { getTranslations } from 'next-intl/server';
import { SequenceEditor } from '@/components/automations/sequence-editor';
import { Gate } from '@/components/gate';

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata() {
  return { title: (await getTranslations('nav'))('automations') };
}

export default async function Page({ params }: Props) {
  const { id } = await params;
  return (
    <Gate anyOf={id === 'new' ? ['automations.manage'] : ['automations.view']}>
      <SequenceEditor id={id === 'new' ? null : id} />
    </Gate>
  );
}
