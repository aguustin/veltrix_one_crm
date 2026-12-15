import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { RoleEditorPage } from '@/components/settings/role-editor';

export async function generateMetadata() {
  return { title: (await getTranslations('settings'))('roles') };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Gate anyOf={['roles.manage', 'users_teams.manage']}>
      <RoleEditorPage roleId={id} />
    </Gate>
  );
}
