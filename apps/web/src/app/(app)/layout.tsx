import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { AccessDenied } from '@/components/access-denied';
import { ActivityUiProvider } from '@/components/activities/provider';
import { PendingRole } from '@/components/pending-role';
import { SessionProvider } from '@/components/session';
import { AppShell } from '@/components/shell/app-shell';
import { getAccess, getMe } from '@/lib/api';

/** Páginas privadas: resuelve sesión, acceso y rol antes de mostrar la carcasa. */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const [me, access] = await Promise.all([getMe(), getAccess()]);
  for (const result of [me, access]) {
    if (!result || (!result.ok && result.status === 401)) {
      const path = (await headers()).get('x-crm-path') ?? '/home';
      redirect(`/auth/login?returnTo=${encodeURIComponent(path)}`);
    }
    if (!result.ok)
      return <AccessDenied code={result.problem?.code} requestId={result.problem?.requestId} />;
  }
  if (!me?.ok || !access?.ok) return null;
  if (!access.data.role)
    return <PendingRole organization={me.data.organization.name} access={access.data} />;

  const collapsed = (await cookies()).get('crm_nav')?.value === 'rail';
  return (
    <SessionProvider me={me.data} access={access.data}>
      <ActivityUiProvider>
        <AppShell initialCollapsed={collapsed}>{children}</AppShell>
      </ActivityUiProvider>
    </SessionProvider>
  );
}
