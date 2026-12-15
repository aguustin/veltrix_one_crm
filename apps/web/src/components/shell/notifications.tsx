'use client';

import { Drawer, EmptyState, IconButton } from '@crm/ui';
import { Bell } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

/** Bandeja. Todavía no hay eventos que notifiquen: el contenido llega con el módulo M13. */
export function Notifications() {
  const t = useTranslations('header');
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton
        icon={Bell}
        iconSize={18}
        label={t('notifications')}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      />
      <Drawer open={open} onOpenChange={setOpen} title={t('notifications')} width={400}>
        <EmptyState
          icon={Bell}
          title={t('notificationsEmpty')}
          description={t('notificationsEmptyBody')}
        />
      </Drawer>
    </>
  );
}
