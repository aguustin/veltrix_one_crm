'use client';

import { useEffect, useRef, useState } from 'react';

/** `key` permite comparar objetos por su contenido en lugar de por referencia. */
export function useDebounced<T>(value: T, ms = 250, key: (value: T) => unknown = (v) => v): T {
  const [debounced, setDebounced] = useState(value);
  const latest = useRef(value);
  latest.current = value;
  const current = key(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(latest.current), ms);
    return () => clearTimeout(timer);
  }, [current, ms]);
  return debounced;
}
