import { getTranslations } from 'next-intl/server';
import { RuleEditor } from '@/components/automations/rule-editor';
import { Gate } from '@/components/gate';

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata() {
  return { title: (await getTranslations('nav'))('automations') };
}

/** `new` crea una regla (desde cero o con `?template=`). */
export default async function Page({ params }: Props) {
  const { id } = await params;
  return (
    <Gate anyOf={id === 'new' ? ['automations.manage'] : ['automations.view']}>
      <RuleEditor id={id === 'new' ? null : id} />
    </Gate>
  );
}
