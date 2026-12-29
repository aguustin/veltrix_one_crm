import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { ReportBuilder } from '@/components/reports/builder';

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata() {
  return { title: (await getTranslations('reports.library'))('title') };
}

/** `new` abre el constructor vacío. */
export default async function Page({ params }: Props) {
  const { id } = await params;
  return (
    <Gate anyOf={['reports.view']}>
      <ReportBuilder id={id === 'new' ? null : id} />
    </Gate>
  );
}
