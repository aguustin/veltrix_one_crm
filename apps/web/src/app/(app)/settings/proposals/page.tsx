import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { ProposalSettingsPage } from '@/components/settings/proposals';

export async function generateMetadata() {
  return { title: (await getTranslations('settings'))('proposals') };
}

export default function Page() {
  return (
    <Gate anyOf={['settings.proposals.manage']}>
      <ProposalSettingsPage />
    </Gate>
  );
}
