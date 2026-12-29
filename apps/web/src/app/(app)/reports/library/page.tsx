import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { LibraryPage } from '@/components/reports/library';

export async function generateMetadata() {
  return { title: (await getTranslations('reports.library'))('title') };
}

export default function Page() {
  return (
    <Gate anyOf={['reports.view']}>
      <LibraryPage />
    </Gate>
  );
}
