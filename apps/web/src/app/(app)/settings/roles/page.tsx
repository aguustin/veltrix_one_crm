import { getTranslations } from 'next-intl/server';
import { RolesPage } from '@/components/settings/roles';
import { Gate } from '@/components/gate';

export async function generateMetadata() {
  return { title: (await getTranslations('settings'))('roles') };
}

export default function Page() {
  return (
    <Gate anyOf={['roles.manage', 'users_teams.manage']}>
      <RolesPage />
    </Gate>
  );
}
