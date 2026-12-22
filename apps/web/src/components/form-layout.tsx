'use client';

import { DEFAULT_FORM_SECTIONS, type FormEntity, type FormLayoutDto } from '@crm/contracts';
import { useQuery } from '@tanstack/react-query';
import { Fragment, type ReactNode } from 'react';
import { api } from '@/lib/client-api';
import { useLabel } from '@/lib/use-label';

/** Secciones y orden del panel de atributos (Configuración → Formularios). */
export const useFormLayout = (entity: FormEntity, variant = '') =>
  useQuery({
    queryKey: ['forms', entity, variant],
    queryFn: () =>
      api<FormLayoutDto>(
        `forms/${entity}${variant ? `?variant=${encodeURIComponent(variant)}` : ''}`,
      ),
    staleTime: 60_000,
  });

/**
 * Ubica cada dato en su sección. `fields` tiene un nodo por referencia (nativo o `cf:<clave>`);
 * null cuando no aplica al registro. Las secciones sin datos no se muestran. Mientras la
 * disposición carga, se usa `fallback` para no mover el panel.
 */
export function LayoutSections({
  layout,
  fallback,
  fields,
  section,
}: {
  layout: FormLayoutDto | undefined;
  fallback: FormLayoutDto['sections'];
  fields: Record<string, ReactNode>;
  section: (s: { key: string; title: string | null }, children: ReactNode) => ReactNode;
}) {
  const label = useLabel();
  const sections = layout?.sections ?? fallback;
  return sections.map((s) => {
    const nodes = s.fields.flatMap((ref) =>
      fields[ref] === null || fields[ref] === undefined
        ? []
        : [<Fragment key={ref}>{fields[ref]}</Fragment>],
    );
    if (nodes.length === 0) return null;
    return (
      <Fragment key={s.key}>
        {section({ key: s.key, title: s.label ? label(s.label) : null }, nodes)}
      </Fragment>
    );
  });
}

/** La disposición predeterminada, con los campos personalizados en su sección. */
export const defaultSections = (
  entity: FormEntity,
  customFields: { key: string }[],
): FormLayoutDto['sections'] =>
  DEFAULT_FORM_SECTIONS[entity].map((s) => ({
    key: s.key,
    label: s.label,
    fields: s.key === 'custom' ? customFields.map((f) => `cf:${f.key}`) : [...s.fields],
  }));

/** Sección de un panel sin secciones propias: la principal va sin título. */
export function PlainSection({ title, children }: { title: string | null; children: ReactNode }) {
  if (title === null) return <>{children}</>;
  return (
    <section className="border-line mt-3 border-t pt-3">
      <h3 className="text-ink-2 mb-1 text-xs font-semibold">{title}</h3>
      {children}
    </section>
  );
}
