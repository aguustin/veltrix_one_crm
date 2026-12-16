import type { PermissionKey } from '@crm/contracts';
import { Card, EmptyState, PageHeader } from '@crm/ui';
import { ChevronRight, House } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { HomeAgenda } from '@/components/activities/my-day';
import { getAccess, getMe } from '@/lib/api';
import { visibleSettings } from '@/lib/navigation';

export default async function HomePage() {
  const [me, access] = await Promise.all([getMe(), getAccess()]);
  if (!me?.ok || !access?.ok) return null;
  const t = await getTranslations();
  const can = (...anyOf: PermissionKey[]) =>
    anyOf.some((key) => (access.data.permissions[key] ?? 'none') !== 'none');
  const setup = visibleSettings(can)
    .filter((g) => g.id !== 'personal')
    .flatMap((g) => g.entries);
  return (
    <>
      <PageHeader
        title={t('home.greeting', { name: me.data.member.displayName })}
        description={me.data.organization.name}
      />
      <div className="flex flex-col gap-4">
        {can('activities.view') ? (
          <Card
            title={t('home.agenda')}
            action={
              <Link href="/activities" className="text-accent-ink text-sm hover:underline">
                {t('home.openAgenda')}
              </Link>
            }
          >
            <HomeAgenda />
          </Card>
        ) : (
          <Card>
            <EmptyState
              icon={House}
              title={t('home.emptyTitle')}
              description={t('home.emptyBody')}
            />
          </Card>
        )}
        {setup.length > 0 ? (
          <Card title={t('home.setupTitle')}>
            <ul className="-mx-2 grid gap-x-4 sm:grid-cols-2 lg:grid-cols-3">
              {setup.map((e) => (
                <li key={e.id}>
                  <Link
                    href={e.href}
                    className="hover:bg-muted flex h-10 items-center justify-between rounded-sm px-2 text-sm"
                  >
                    {t(`settings.${e.id}`)}
                    <ChevronRight size={16} strokeWidth={1.5} aria-hidden className="text-ink-3" />
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
      </div>
    </>
  );
}
