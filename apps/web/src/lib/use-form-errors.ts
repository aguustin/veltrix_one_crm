'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import type { z } from 'zod';
import { ApiError } from './client-api';
import { useErrors } from './use-errors';

type Errors = Record<string, string>;

/**
 * Errores por campo de un formulario. Los del esquema (antes de enviar) y los de la API usan las
 * mismas rutas y códigos, así que se muestran igual.
 */
export function useFormErrors() {
  const t = useTranslations();
  const { showError } = useErrors();
  const [errors, setErrors] = useState<Errors>({});

  const text = useCallback(
    (code: string) => {
      const key = code === 'too_small' || code === 'invalid_type' ? 'required' : code;
      return t(t.has(`validation.${key}`) ? `validation.${key}` : 'validation.invalid');
    },
    [t],
  );

  /** Valida y devuelve los datos, o null y deja los errores a la vista. */
  const check = useCallback(<S extends z.ZodTypeAny>(schema: S, body: unknown) => {
    const result = schema.safeParse(body);
    const found: Errors = {};
    for (const issue of result.error?.issues ?? []) {
      found[issue.path.join('.')] ??=
        issue.code === 'custom' ? String(issue.params?.code ?? 'invalid') : issue.code;
    }
    setErrors(found);
    return result.success ? (result.data as z.output<S>) : null;
  }, []);

  /** Muestra los errores de la API en sus campos; los demás, como aviso. */
  const fromApi = useCallback(
    (error: unknown) => {
      const fields = error instanceof ApiError ? (error.problem?.fieldErrors ?? []) : [];
      setErrors(Object.fromEntries(fields.map((f) => [f.path, f.code])));
      showError(error);
    },
    [showError],
  );

  const errorOf = useCallback(
    (path: string): string | undefined => (errors[path] ? text(errors[path]) : undefined),
    [errors, text],
  );

  return { errors, errorOf, check, fromApi, clear: useCallback(() => setErrors({}), []) };
}
