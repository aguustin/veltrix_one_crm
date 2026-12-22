import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { SectorPackagesPage } from '@/components/settings/personalization';

export async function generateMetadata() {
  return { title: (await getTranslations('settings'))('sectorPackages') };
}

export default function Page() {
  return (
    <Gate anyOf={['settings.organization.manage']}>
      <SectorPackagesPage />
    </Gate>
  );
}
