import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { CatalogPage } from '@/components/catalog/page';

export async function generateMetadata() {
  return { title: (await getTranslations('nav'))('catalog') };
}

export default function Page() {
  return (
    <Gate anyOf={['catalog.view']}>
      <CatalogPage />
    </Gate>
  );
}
