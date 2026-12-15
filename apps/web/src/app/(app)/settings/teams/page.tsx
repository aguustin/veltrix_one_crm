import { getTranslations } from 'next-intl/server';
import { TeamsPage } from '@/components/settings/teams';
import { Gate } from '@/components/gate';

export async function generateMetadata() {
  return { title: (await getTranslations('settings'))('teams') };
}

export default function Page() {
  return (
    <Gate anyOf={['users_teams.manage']}>
      <TeamsPage />
    </Gate>
  );
}
