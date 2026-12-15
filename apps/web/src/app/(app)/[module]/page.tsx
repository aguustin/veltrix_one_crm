import { EmptyState, PageHeader } from '@crm/ui';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Gate } from '@/components/gate';
import { MODULES } from '@/lib/navigation';

type Props = { params: Promise<{ module: string }> };

const find = async (params: Props['params']) => {
  const { module } = await params;
  return MODULES.find((m) => m.href === `/${module}`);
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const found = await find(params);
  const t = await getTranslations('nav');
  return found ? { title: t(found.id) } : {};
}

/** Módulos de la navegación que todavía no tienen pantallas. Cada etapa crea su propia ruta. */
export default async function ModulePage({ params }: Props) {
  const found = await find(params);
  if (!found?.permission) notFound();
  const t = await getTranslations();
  return (
    <Gate anyOf={[found.permission]}>
      <PageHeader title={t(`nav.${found.id}`)} />
      <EmptyState
        icon={found.icon}
        title={t('module.emptyTitle')}
        description={t('module.emptyBody')}
      />
    </Gate>
  );
}
