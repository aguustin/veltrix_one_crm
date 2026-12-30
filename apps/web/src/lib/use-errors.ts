'use client';

import { toast } from '@crm/ui';
import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import type { FieldError as FormError } from 'react-hook-form';
import { ApiError } from './client-api';

/** Textos para los errores de la API y de los formularios. */
export function useErrors() {
  const t = useTranslations();

  const message = useCallback(
    (error: unknown): string => {
      if (!(error instanceof ApiError)) return t('errors.generic');
      if (error.code === 'offline')
        return t(error.status === 0 ? 'offline.blocked' : 'offline.notSaved');
      if (error.problem?.detail === 'required_fields') return t('validation.required_fields');
      const field = error.problem?.fieldErrors?.find((f) => t.has(`validation.${f.code}`));
      if (field) return t(`validation.${field.code}`);
      return t.has(`problems.${error.code}`) ? t(`problems.${error.code}`) : t('errors.generic');
    },
    [t],
  );

  const showError = useCallback(
    (error: unknown) => {
      const requestId = error instanceof ApiError ? error.problem?.requestId : undefined;
      const unexpected = !(error instanceof ApiError) || error.status >= 500;
      toast({
        title: message(error),
        tone: 'error',
        ...(unexpected && requestId ? { description: t('errors.reference', { requestId }) } : {}),
      });
    },
    [message, t],
  );

  /** Mensaje de un campo: los esquemas de los contratos no llevan textos para el usuario. */
  const fieldError = useCallback(
    (error: FormError | undefined): string | undefined => {
      if (!error) return undefined;
      const missing = error.type === 'too_small' || error.type === 'invalid_type';
      return t(missing ? 'validation.required' : 'validation.invalid');
    },
    [t],
  );

  return { message, showError, fieldError };
}
