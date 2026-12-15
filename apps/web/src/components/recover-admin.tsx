'use client';

import { Banner, Button, ConfirmDialog } from '@crm/ui';
import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { useErrors } from '@/lib/use-errors';

/** Recuperación del administrador del CRM por un administrador global (D37). */
export function RecoverAdminButton({ size }: { size?: 'sm' }) {
  const t = useTranslations('access');
  const { showError } = useErrors();
  const [open, setOpen] = useState(false);
  const recover = useMutation({
    mutationFn: () => api('access/recover-admin', { method: 'POST', body: {} }),
    // Recarga completa: cambian el rol, la navegación y lo que puede mostrar cada página.
    onSuccess: () => window.location.reload(),
    onError: (error) => {
      setOpen(false);
      showError(error);
    },
  });
  return (
    <>
      <Button variant="primary" size={size} onClick={() => setOpen(true)}>
        {t('recoverAction')}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={t('recoverConfirm')}
        description={t('recoverConfirmBody')}
        confirmLabel={t('recoverAction')}
        loading={recover.isPending || recover.isSuccess}
        onConfirm={() => recover.mutate()}
      />
    </>
  );
}

export function RecoverAdminBanner() {
  const t = useTranslations('access');
  const { access } = useSession();
  if (!access.canRecoverAdmin) return null;
  return (
    <div className="mb-4">
      <Banner tone="warn" action={<RecoverAdminButton size="sm" />}>
        {t('recoverBody')}
      </Banner>
    </div>
  );
}
