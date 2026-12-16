'use client';

import { Dialog, Kbd } from '@crm/ui';
import { useTranslations } from 'next-intl';
import type { AppModule } from '@/lib/navigation';

export function ShortcutsDialog({
  open,
  onOpenChange,
  modules,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  modules: AppModule[];
}) {
  const t = useTranslations();
  const rows: [string, string[]][] = [
    [t('shortcuts.palette'), ['Ctrl', 'K']],
    [t('shortcuts.create'), ['C']],
    [t('shortcuts.localSearch'), ['/']],
    [t('shortcuts.rows'), ['J', 'K']],
    [t('shortcuts.help'), ['?']],
    ...modules
      .filter((m) => m.key)
      .map((m): [string, string[]] => [
        t('shortcuts.goTo', { place: t(`nav.${m.id}`) }),
        ['G', m.key!.toUpperCase()],
      ]),
  ];
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('header.help')}>
      <dl className="flex flex-col gap-2 text-sm">
        {rows.map(([label, keys]) => (
          <div key={label} className="flex items-center justify-between gap-4">
            <dt>{label}</dt>
            <dd className="flex gap-1">
              {keys.map((k) => (
                <Kbd key={k}>{k}</Kbd>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}
