import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

// La escala tipográfica propia se declara para que `text-kpi` no se confunda con un color.
const merge = extendTailwindMerge({
  extend: { classGroups: { 'font-size': [{ text: ['kpi', 'md'] }] } },
});

export const cn = (...inputs: ClassValue[]): string => merge(clsx(inputs));
