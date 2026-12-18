import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { ForecastPage } from '@/components/opportunities/forecast';

export async function generateMetadata() {
  return { title: (await getTranslations('opportunities.forecast'))('title') };
}

export default function Page() {
  return (
    <Gate anyOf={['opportunities.view']}>
      <ForecastPage />
    </Gate>
  );
}
