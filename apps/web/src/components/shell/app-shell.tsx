'use client';

import { Button, IconButton } from '@crm/ui';
import { PanelLeft, Search } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useState, type ReactNode } from 'react';
import { HelpPanel, topicOf } from '@/components/help/help';
import { DemoBanner, ModuleTour } from '@/components/onboarding/start';
import { useSession } from '@/components/session';
import { visibleModules } from '@/lib/navigation';
import { useRealtime } from '@/lib/notifications';
import { RecoverAdminBanner } from '../recover-admin';
import { RequirementsGate } from '../requirements-gate';
import { BottomNav } from './bottom-nav';
import { CreateMenu } from './create-menu';
import { Notifications } from './notifications';
import { OfflineBanner, PwaSupport } from './offline';
import { Palette } from './palette';
import { ShortcutsDialog } from './shortcuts-dialog';
import { Sidebar } from './sidebar';
import { UserMenu } from './user-menu';
import { useShortcuts } from './use-shortcuts';

export const NAV_COOKIE = 'crm_nav';

/** Carcasa de la aplicación (docs/ux-ui.md §3): navegación integrada colapsable y encabezado. */
export function AppShell({
  initialCollapsed,
  children,
}: {
  initialCollapsed: boolean;
  children: ReactNode;
}) {
  const t = useTranslations();
  const session = useSession();
  const modules = visibleModules(session);
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  // Por debajo de 1024 px la navegación es siempre un riel; al expandirla se superpone.
  const [overlay, setOverlay] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [articleOpen, setArticleOpen] = useState(false);
  const pathname = usePathname();
  const [createOpen, setCreateOpen] = useState(false);

  useRealtime();
  useShortcuts({
    modules,
    openPalette: useCallback(() => setPaletteOpen(true), []),
    openHelp: useCallback(() => setHelpOpen(true), []),
    openCreate: useCallback(() => setCreateOpen(true), []),
  });

  const toggleNav = () => {
    if (!window.matchMedia('(min-width: 1024px)').matches) return setOverlay((v) => !v);
    const next = !collapsed;
    setCollapsed(next);
    document.cookie = `${NAV_COOKIE}=${next ? 'rail' : 'full'}; path=/; max-age=31536000; samesite=lax`;
  };

  return (
    <RequirementsGate>
      <div className="grid h-dvh grid-cols-[minmax(0,1fr)] grid-rows-[52px_minmax(0,1fr)_auto]">
        <a
          href="#content"
          className="bg-accent text-on-accent sr-only z-70 rounded-sm px-3 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
        >
          {t('nav.skip')}
        </a>
        <header className="border-line-strong bg-surface flex items-center gap-2 border-b px-3">
          <IconButton
            icon={PanelLeft}
            iconSize={18}
            label={t('nav.toggle')}
            aria-controls="main-nav"
            onClick={toggleNav}
            className="max-md:hidden"
          />
          <Link href="/home" className="flex items-center gap-2 rounded-sm font-semibold">
            <BrandMark />
            <span className="max-md:sr-only">{t('app.shortName')}</span>
          </Link>
          <div className="flex flex-1 justify-center">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label={t('header.searchLabel')}
              aria-keyshortcuts="Control+K Meta+K"
              className="border-line-strong bg-sunken text-ink-3 hover:border-line-control flex h-8 w-full max-w-110 items-center gap-2 rounded-sm border px-2.5 text-sm transition-colors duration-120"
            >
              <Search size={16} strokeWidth={1.5} aria-hidden />
              <span className="flex-1 truncate text-left">{t('header.search')}</span>
              <kbd className="font-sans text-xs max-lg:hidden">{'Ctrl K'}</kbd>
            </button>
          </div>
          <CreateMenu
            open={createOpen}
            onOpenChange={setCreateOpen}
            className="max-md:hidden"
            variant="button"
          />
          <Notifications />
          <Button
            variant="tertiary"
            aria-label={t('help.open')}
            title={t('help.open')}
            onClick={() => setArticleOpen(true)}
            className="aspect-square px-0 max-md:hidden"
          >
            {'?'}
          </Button>
          <UserMenu />
        </header>

        <div className="flex min-h-0">
          <Sidebar
            modules={modules}
            collapsed={collapsed}
            overlay={overlay}
            onNavigate={() => setOverlay(false)}
          />
          <main
            id="content"
            tabIndex={-1}
            className="relative min-w-0 flex-1 overflow-auto outline-none"
          >
            <div className="mx-auto max-w-360 p-6 max-md:p-4 max-md:pb-20">
              <OfflineBanner />
              <RecoverAdminBanner />
              <DemoBanner />
              <ModuleTour />
              {children}
            </div>
          </main>
        </div>
        <PwaSupport />
        <BottomNav modules={modules} />
        <CreateMenu variant="fab" className="md:hidden" />

        <Palette open={paletteOpen} onOpenChange={setPaletteOpen} modules={modules} />
        <ShortcutsDialog open={helpOpen} onOpenChange={setHelpOpen} modules={modules} />
        <HelpPanel
          topic={topicOf(pathname)}
          open={articleOpen}
          onOpenChange={setArticleOpen}
          onShortcuts={() => setHelpOpen(true)}
        />
      </div>
    </RequirementsGate>
  );
}

export function BrandMark() {
  return (
    <span
      aria-hidden
      className="bg-accent text-on-accent grid size-6 shrink-0 place-items-center rounded-sm text-sm font-semibold"
    >
      {'V'}
    </span>
  );
}
