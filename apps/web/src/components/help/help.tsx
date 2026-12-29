'use client';

import { Button, Drawer, IconButton, Tip } from '@crm/ui';
import { CircleHelp } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

/** Pantallas con artículo de ayuda (docs/ux-ui.md §7.20). */
export const HELP_TOPICS = [
  'home',
  'customers',
  'leads',
  'opportunities',
  'activities',
  'proposals',
  'renewals',
  'communication',
  'automations',
  'notifications',
  'catalog',
  'reports',
  'imports',
  'audit',
  'settings',
] as const;
export type HelpTopic = (typeof HELP_TOPICS)[number];

/** Artículo de la pantalla actual según la ruta. */
export function topicOf(pathname: string): HelpTopic {
  const [first, second] = pathname.split('/').filter(Boolean);
  if (first === 'settings' && (second === 'imports' || second === 'audit')) return second;
  return HELP_TOPICS.includes(first as HelpTopic) ? (first as HelpTopic) : 'home';
}

/** Icono (?) de un encabezado: abre el panel con el artículo de la pantalla. */
export function HelpButton({ topic }: { topic?: HelpTopic }) {
  const t = useTranslations('help');
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton
        icon={CircleHelp}
        size="sm"
        label={t('open')}
        onClick={() => setOpen(true)}
        className="text-ink-3"
      />
      <HelpPanel topic={topic ?? topicOf(pathname)} open={open} onOpenChange={setOpen} />
    </>
  );
}

export function HelpPanel({
  topic,
  open,
  onOpenChange,
  onShortcuts,
}: {
  topic: HelpTopic;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onShortcuts?: () => void;
}) {
  const t = useTranslations('help');
  const points = t.raw(`articles.${topic}.points`) as string[];
  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      width={420}
      title={t(`articles.${topic}.title`)}
      description={t('panel')}
      footer={
        onShortcuts ? (
          <Button
            onClick={() => {
              onOpenChange(false);
              onShortcuts();
            }}
          >
            {t('shortcuts')}
          </Button>
        ) : undefined
      }
    >
      <article className="flex flex-col gap-3 text-sm">
        <p>{t(`articles.${topic}.intro`)}</p>
        <ul className="flex list-disc flex-col gap-2 pl-5">
          {points.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      </article>
    </Drawer>
  );
}

/** Campos complejos: explicación breve al pasar o enfocar el (?). */
export const FIELD_HELP = ['probability', 'stalled', 'scope'] as const;
export function FieldHelp({ field }: { field: (typeof FIELD_HELP)[number] }) {
  const t = useTranslations('help.fields');
  return (
    <Tip label={t(`${field}.body`)}>
      <button
        type="button"
        aria-label={t(`${field}.label`)}
        className="text-ink-3 hover:text-ink inline-flex align-middle"
      >
        <CircleHelp size={14} strokeWidth={1.5} aria-hidden />
      </button>
    </Tip>
  );
}
