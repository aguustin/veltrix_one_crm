'use client';

import type { SeriesScope } from '@crm/contracts';
import { Button, Dialog } from '@crm/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

const SCOPES: readonly SeriesScope[] = ['this', 'following', 'all'];

/** Sólo esta · Esta y las siguientes · Todas. */
export function ScopeDialog({
  title,
  confirmLabel,
  danger,
  saving,
  scopes = SCOPES,
  onClose,
  onConfirm,
}: {
  title: string;
  confirmLabel: string;
  danger?: boolean;
  saving?: boolean;
  scopes?: readonly SeriesScope[];
  onClose: () => void;
  onConfirm: (scope: SeriesScope) => void;
}) {
  const t = useTranslations();
  const [scope, setScope] = useState<SeriesScope>(scopes[0] ?? 'this');
  return (
    <Dialog
      open
      size="sm"
      onOpenChange={(open) => !open && onClose()}
      title={title}
      footer={
        <>
          <Button onClick={onClose}>{t('ui.cancel')}</Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            loading={saving ?? false}
            onClick={() => onConfirm(scope)}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <fieldset className="flex flex-col gap-1">
        <legend className="sr-only">{title}</legend>
        {scopes.map((s) => (
          <label key={s} className="hover:bg-muted flex items-start gap-2 rounded-sm p-2 text-sm">
            <input
              type="radio"
              name="scope"
              checked={scope === s}
              onChange={() => setScope(s)}
              className="accent-accent mt-0.5 size-4"
            />
            <span>
              <span className="font-medium">{t(`activities.scope.${s}`)}</span>
              <span className="text-ink-3 block text-xs">{t(`activities.scope.${s}Hint`)}</span>
            </span>
          </label>
        ))}
      </fieldset>
    </Dialog>
  );
}
