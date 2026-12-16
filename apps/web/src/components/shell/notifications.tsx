'use client';

import { buttonClass, Drawer, IconButton } from '@crm/ui';
import { Bell } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Inbox } from '@/components/notifications/inbox';
import { useUnread } from '@/lib/notifications';
import { CountBadge } from './count-badge';

/** Campana del encabezado, con los avisos sin leer, y la bandeja. */
export function Notifications() {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const { data: unread = 0 } = useUnread();
  const close = () => setOpen(false);
  return (
    <>
      <span className="relative">
        <IconButton
          icon={Bell}
          iconSize={18}
          label={
            unread > 0 ? t('notifications.bell', { count: unread }) : t('header.notifications')
          }
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
        />
        <CountBadge count={unread} className="pointer-events-none absolute -top-0.5 -right-0.5" />
      </span>
      <Drawer
        open={open}
        onOpenChange={setOpen}
        title={t('header.notifications')}
        width={420}
        footer={
          <Link href="/notifications" onClick={close} className={buttonClass()}>
            {t('notifications.seeAll')}
          </Link>
        }
      >
        <Inbox onNavigate={close} />
      </Drawer>
    </>
  );
}
