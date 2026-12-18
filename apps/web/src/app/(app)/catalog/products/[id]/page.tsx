import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { ProductDetail } from '@/components/catalog/product-detail';

export async function generateMetadata() {
  return { title: (await getTranslations('nav'))('catalog') };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Gate anyOf={['catalog.view']}>
      <ProductDetail key={id} id={id} />
    </Gate>
  );
}
