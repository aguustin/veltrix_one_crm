import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { RoleEditorPage } from '@/components/settings/role-editor';

export async function generateMetadata() {
  return { title: (await getTranslations('roles'))('create') };
}

export default async function Page({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const { from } = await searchParams;
  return (
    <Gate anyOf={['roles.manage']}>
      <RoleEditorPage copyFrom={from} />
    </Gate>
  );
}
