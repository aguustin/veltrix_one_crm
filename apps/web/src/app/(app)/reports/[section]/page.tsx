import { ReportSection } from '@crm/contracts';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { ReportsPage } from '@/components/reports/page';

export async function generateMetadata() {
  return { title: (await getTranslations('reports'))('title') };
}

export default async function Page({ params }: { params: Promise<{ section: string }> }) {
  const parsed = ReportSection.safeParse((await params).section);
  if (!parsed.success) notFound();
  return (
    <Gate anyOf={['reports.view']}>
      <ReportsPage section={parsed.data} />
    </Gate>
  );
}
