'use client';

import type { MeResponse, MyPermissions, UpdatePreferences } from '@crm/contracts';
import { toast } from '@crm/ui';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { api } from '@/lib/client-api';
import type { AccessView } from '@/lib/navigation';
import { useErrors } from '@/lib/use-errors';

interface SessionValue extends AccessView {
  me: MeResponse;
  access: MyPermissions;
}
const SessionContext = createContext<SessionValue | null>(null);

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('Falta <SessionProvider>');
  return value;
}

/** E13: configuración regional de formatos; null fuera de la sesión (usa la del idioma). */
export const useFormatLocale = (): string | null =>
  useContext(SessionContext)?.me.effective.formatLocale ?? null;

/** Usuario y permisos. Se actualizan al volver a la ventana y tras un rechazo de la API. */
export function SessionProvider({
  me,
  access: initial,
  children,
}: {
  me: MeResponse;
  access: MyPermissions;
  children: ReactNode;
}) {
  const router = useRouter();
  const { data: access } = useQuery({
    queryKey: ['me', 'permissions'],
    queryFn: () => api<MyPermissions>('me/permissions'),
    initialData: initial,
    staleTime: 5_000,
  });

  // Las páginas comprueban el permiso en el servidor: si el rol cambió, hay que volver a pedirlas.
  const roleId = access.role?.id;
  const serverRoleId = initial.role?.id;
  useEffect(() => {
    if (roleId !== serverRoleId) router.refresh();
  }, [roleId, serverRoleId, router]);

  const value = useMemo<SessionValue>(
    () => ({
      me,
      access,
      can: (...anyOf) => anyOf.some((key) => (access.permissions[key] ?? 'none') !== 'none'),
      hasFeature: (feature) => me.entitlements.features.includes(feature),
    }),
    [me, access],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

function applyToDocument(patch: UpdatePreferences): void {
  const { dataset } = document.documentElement;
  if (patch.theme === 'system') delete dataset.theme;
  else if (patch.theme) dataset.theme = patch.theme;
  if (patch.density) dataset.density = patch.density;
}

/** Guarda preferencias personales y las aplica sin recargar. Si falla, las revierte. */
export function usePreferences() {
  const { me } = useSession();
  const router = useRouter();
  const t = useTranslations('preferences');
  const { showError } = useErrors();
  const save = async (patch: UpdatePreferences, options: { quiet?: boolean } = {}) => {
    applyToDocument(patch);
    try {
      await api('me/preferences', { method: 'PATCH', body: patch });
      if (!options.quiet) toast({ title: t('saved') });
      router.refresh();
    } catch (error) {
      const { theme, density } = me.preferences;
      applyToDocument({ theme, density });
      showError(error);
    }
  };
  return { preferences: me.preferences, save };
}
