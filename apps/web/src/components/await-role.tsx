'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** Entra al CRM en cuanto asignan el rol, sin que la persona tenga que recargar. */
export function AwaitRole() {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) router.refresh();
    }, 5_000);
    return () => clearInterval(timer);
  }, [router]);
  return null;
}
