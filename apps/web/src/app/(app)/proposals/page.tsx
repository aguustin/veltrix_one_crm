import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { ProposalsPage } from '@/components/proposals/list';

export async function generateMetadata() {
  return { title: (await getTranslations('nav'))('proposals') };
}

export default function Page() {
  return (
    <Gate anyOf={['proposals.view']}>
      <ProposalsPage />
    </Gate>
  );
}
