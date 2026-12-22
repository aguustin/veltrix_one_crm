'use client';

import type { ContactPointInput, LeadDto, OpportunityDto } from '@crm/contracts';
import { Button, Dialog, Field, Input, Select } from '@crm/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { CustomFieldInput, useCustomFields } from '@/components/customers/custom-fields';
import { CountrySelect, CustomerSelect, ListSelect } from '@/components/customers/pickers';
import { useSession } from '@/components/session';
import { api, ApiError } from '@/lib/client-api';
import { useLookups } from '@/lib/customers';
import { useErrors } from '@/lib/use-errors';
import { useLabel } from '@/lib/use-label';

type Entity = 'lead' | 'opportunity';
type Ask = (entity: Entity, id: string, paths: string[]) => Promise<number | null>;

const GateContext = createContext<Ask | null>(null);

/** Campos que faltan según el error de la API: las reglas de obligatoriedad (E8). */
export const missingFields = (error: unknown): string[] =>
  error instanceof ApiError && error.code === 'validation_failed'
    ? (error.problem?.fieldErrors ?? []).filter((f) => f.code === 'required').map((f) => f.path)
    : [];

/**
 * Corre una transición; si la bloquean campos obligatorios, los pide en un formulario breve,
 * los guarda y la reintenta con la versión nueva. Si se cancela, propaga el error original.
 */
export function useWithRequirements() {
  const ask = useContext(GateContext);
  return useCallback(
    async <T,>(entity: Entity, id: string, run: (version?: number) => Promise<T>): Promise<T> => {
      try {
        return await run();
      } catch (error) {
        const paths = missingFields(error);
        if (!ask || paths.length === 0) throw error;
        const version = await ask(entity, id, paths);
        if (version === null) throw error;
        return run(version);
      }
    },
    [ask],
  );
}

interface Pending {
  entity: Entity;
  id: string;
  paths: string[];
  resolve: (version: number | null) => void;
}

export function RequirementsGate({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<Pending | null>(null);
  const current = useRef<Pending | null>(null);
  const ask = useCallback<Ask>(
    (entity, id, paths) =>
      new Promise((resolve) => {
        current.current?.resolve(null);
        const next = { entity, id, paths, resolve };
        current.current = next;
        setPending(next);
      }),
    [],
  );
  const close = (version: number | null) => {
    pending?.resolve(version);
    current.current = null;
    setPending(null);
  };
  return (
    <GateContext.Provider value={ask}>
      {children}
      {pending ? <RequiredDialog key={pending.id} pending={pending} onClose={close} /> : null}
    </GateContext.Provider>
  );
}

function RequiredDialog({
  pending,
  onClose,
}: {
  pending: Pending;
  onClose: (version: number | null) => void;
}) {
  const t = useTranslations();
  const label = useLabel();
  const client = useQueryClient();
  const { me } = useSession();
  const { showError } = useErrors();
  const { data: lookups } = useLookups();
  const custom = useCustomFields(pending.entity);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [currency, setCurrency] = useState(me.organization.baseCurrency ?? '');
  const [saving, setSaving] = useState(false);
  const set = (path: string) => (v: unknown) => setValues((prev) => ({ ...prev, [path]: v }));
  const filled = (v: unknown) =>
    v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0);
  const complete =
    pending.paths.every((p) => filled(values[p])) &&
    (!pending.paths.includes('amount') || currency !== '');

  const native = (path: string): ReactNode => {
    const value = (values[path] as string | null | undefined) ?? null;
    const text = (type = 'text') => (
      <Input
        type={type}
        value={value ?? ''}
        onChange={(e) => set(path)(e.target.value.trim() ? e.target.value : null)}
      />
    );
    switch (path) {
      case 'email':
        return text('email');
      case 'phone':
        return text('tel');
      case 'website':
        return text('url');
      case 'expectedCloseDate':
        return text('date');
      case 'sourceId':
        return <ListSelect list="lead_source" value={value} onChange={set(path)} />;
      case 'countryCode':
        return <CountrySelect value={value} onChange={set(path)} />;
      case 'primaryContactId':
        return <CustomerSelect kind="person" value={value} onChange={set(path)} />;
      case 'amount':
        return (
          <div className="flex gap-2">
            <Input
              inputMode="decimal"
              value={value ?? ''}
              onChange={(e) => set(path)(e.target.value.replace(',', '.') || null)}
            />
            <Select
              aria-label={t('opportunities.fields.currency')}
              className="w-28"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
            >
              {(lookups?.currencies ?? []).map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          </div>
        );
      default:
        return text();
    }
  };
  const nameOf = (path: string) => {
    if (path.startsWith('customFields.')) {
      const f = custom.find((x) => `customFields.${x.key}` === path);
      return f ? label(f.label) : path;
    }
    if (pending.entity === 'lead') return t(`leads.fields.${path}`);
    const key = path === 'primaryContactId' ? 'primaryContact' : path;
    return t.has(`opportunities.fields.${key}`)
      ? t(`opportunities.fields.${key}`)
      : t(`opportunities.columns.${key}`);
  };

  const save = async () => {
    setSaving(true);
    try {
      const base = pending.entity === 'lead' ? 'leads' : 'opportunities';
      const record = await api<LeadDto | OpportunityDto>(`${base}/${pending.id}`);
      const body: Record<string, unknown> = { version: record.version };
      const customFields: Record<string, unknown> = {};
      for (const path of pending.paths) {
        const v = values[path];
        if (path.startsWith('customFields.')) customFields[path.slice(13)] = v;
        else if (path === 'amount') Object.assign(body, { amount: v, currency });
        else if (path !== 'email' && path !== 'phone') body[path] = v;
      }
      if (Object.keys(customFields).length > 0) body.customFields = customFields;
      if (pending.entity === 'lead' && (values.email || values.phone)) {
        const lead = record as LeadDto;
        const points: ContactPointInput[] = lead.contactPoints.map((c) => ({
          id: c.id,
          type: c.type,
          label: c.label,
          value: c.value,
          isPrimary: c.isPrimary,
        }));
        for (const type of ['email', 'phone'] as const) {
          const v = values[type];
          if (typeof v === 'string' && v.trim()) {
            points.push({ type, label: 'work', value: v.trim(), isPrimary: true });
          }
        }
        body.contactPoints = points;
      }
      const saved = await api<LeadDto | OpportunityDto>(`${base}/${pending.id}`, {
        method: 'PATCH',
        body,
      });
      client.setQueryData([pending.entity, saved.id], saved);
      onClose(saved.version);
    } catch (error) {
      showError(error);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      size="sm"
      onOpenChange={(open) => !open && onClose(null)}
      title={t('requirements.title')}
      description={t('requirements.body')}
      footer={
        <>
          <Button onClick={() => onClose(null)}>{t('ui.cancel')}</Button>
          <Button
            type="submit"
            form="required-fields"
            variant="primary"
            loading={saving}
            disabled={!complete}
          >
            {t('requirements.saveAndContinue')}
          </Button>
        </>
      }
    >
      <form
        id="required-fields"
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (complete) void save();
        }}
      >
        {pending.paths.map((path) => {
          const field = path.startsWith('customFields.')
            ? custom.find((x) => `customFields.${x.key}` === path)
            : undefined;
          return (
            <Field key={path} label={nameOf(path)} required>
              {field ? (
                <CustomFieldInput field={field} value={values[path] ?? null} onChange={set(path)} />
              ) : (
                native(path)
              )}
            </Field>
          );
        })}
      </form>
    </Dialog>
  );
}
