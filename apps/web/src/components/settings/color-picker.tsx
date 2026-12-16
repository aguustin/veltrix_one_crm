'use client';

import { CategoryColor } from '@crm/contracts';
import { CategoryDot, cn } from '@crm/ui';
import { useTranslations } from 'next-intl';

/** Paleta categórica del sistema visual: no se eligen colores libres. */
export function ColorPicker({
  value,
  onChange,
  allowNone = false,
}: {
  value: CategoryColor | null;
  onChange: (color: CategoryColor | null) => void;
  allowNone?: boolean;
}) {
  const t = useTranslations('lists');
  return (
    <fieldset>
      <legend className="mb-1 text-sm font-medium">{t('color')}</legend>
      <div className="flex flex-wrap gap-1.5">
        {[...(allowNone ? [null] : []), ...CategoryColor.options].map((c) => (
          <label
            key={c ?? 'none'}
            className={cn(
              'has-focus-visible:outline-accent inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-sm border px-2 text-sm has-focus-visible:outline-2 has-focus-visible:outline-offset-2',
              value === c ? 'border-accent bg-accent-subtle' : 'border-line-strong hover:bg-muted',
            )}
          >
            <input
              type="radio"
              name="color"
              className="sr-only"
              checked={value === c}
              onChange={() => onChange(c)}
            />
            {c ? <CategoryDot color={c} /> : null}
            {c ? t(`colors.${c}`) : t('noColor')}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
