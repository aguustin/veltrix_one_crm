import type { PermissionKey } from '@crm/contracts';
import { Card } from '@crm/ui';
import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { HomeDashboard } from '@/components/home/dashboard';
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
  const setupCard =
    setup.length > 0 ? (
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
    ) : null;
  return <HomeDashboard setup={setupCard} />;
}
