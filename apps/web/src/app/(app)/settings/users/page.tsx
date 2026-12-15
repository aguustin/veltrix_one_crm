import { getTranslations } from 'next-intl/server';
import { UsersPage } from '@/components/settings/users';
import { Gate } from '@/components/gate';

export async function generateMetadata() {
  return { title: (await getTranslations('settings'))('users') };
}

export default function Page() {
  return (
    <Gate anyOf={['users_teams.manage']}>
      <UsersPage />
    </Gate>
  );
}
