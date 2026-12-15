'use client';

import { buttonClass, cn } from '@crm/ui';
import { Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Menu, MenuItem } from '@crm/ui';
import { useSession } from '@/components/session';
import { CREATE_ACTIONS } from '@/lib/navigation';

/** Crear (+): en el encabezado y, en móvil, como botón flotante. Se oculta si no hay qué crear. */
export function CreateMenu({
  variant,
  className,
  open,
  onOpenChange,
}: {
  variant: 'button' | 'fab';
  className?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const t = useTranslations('header');
  const router = useRouter();
  const { can } = useSession();
  const actions = CREATE_ACTIONS.filter((a) => can(a.permission));
  if (actions.length === 0) return null;

  return (
    <Menu
      open={open}
      onOpenChange={onOpenChange}
      trigger={
        <button
          type="button"
          aria-label={t('create')}
          className={
            variant === 'fab'
              ? cn(
                  'bg-accent text-on-accent shadow-menu fixed right-4 bottom-[calc(72px+env(safe-area-inset-bottom))] z-30 grid size-13 place-items-center rounded-full',
                  className,
                )
              : cn(buttonClass('primary'), className)
          }
        >
          <Plus size={variant === 'fab' ? 22 : 16} strokeWidth={1.5} aria-hidden />
          {variant === 'fab' ? null : <span className="max-lg:sr-only">{t('create')}</span>}
        </button>
      }
    >
      {actions.map((a) => (
        <MenuItem key={a.id} onSelect={() => router.push(a.href)}>
          {t(a.label)}
        </MenuItem>
      ))}
    </Menu>
  );
}
