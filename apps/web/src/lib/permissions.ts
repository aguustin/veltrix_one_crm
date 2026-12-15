import {
  minScope,
  PERMISSION_KEYS,
  PERMISSIONS,
  type PermissionKey,
  type PermissionScope,
} from '@crm/contracts';

export type Grants = Partial<Record<PermissionKey, PermissionScope>>;

export const MATRIX_ACTIONS = [
  'view',
  'create',
  'edit',
  'delete',
  'export',
  'import',
  'assign',
] as const;
export const MATRIX_RESOURCES = [
  'customers',
  'leads',
  'opportunities',
  'proposals',
  'activities',
  'services',
  'catalog',
  'goals',
  'reports',
  'communication',
  'automations',
] as const;

const matrixKeys = new Set<string>(
  MATRIX_RESOURCES.flatMap((r) => MATRIX_ACTIONS.map((a) => `${r}.${a}`)),
);
export const isMatrixKey = (key: string) => matrixKeys.has(key);

/** Permisos que no entran en la matriz: especiales de cada módulo y de administración. */
export const SPECIAL_KEYS = PERMISSION_KEYS.filter((k) => !isMatrixKey(k));
const resources = new Set<string>(MATRIX_RESOURCES);
export const MODULE_SPECIALS = SPECIAL_KEYS.filter((k) => resources.has(PERMISSIONS[k].resource));
export const ADMIN_SPECIALS = SPECIAL_KEYS.filter((k) => !resources.has(PERMISSIONS[k].resource));

/**
 * Aplica las dependencias entre permisos: ninguna acción supera a la que necesita (normalmente
 * "Ver"). Es lo mismo que hace la API al evaluar; aquí evita mostrar y guardar algo sin efecto.
 */
export function resolveGrants(raw: Grants): Record<PermissionKey, PermissionScope> {
  const out = {} as Record<PermissionKey, PermissionScope>;
  const resolve = (key: PermissionKey): PermissionScope => {
    if (out[key]) return out[key];
    const { requires, kind } = PERMISSIONS[key];
    let scope = raw[key] ?? 'none';
    if (requires) {
      const base = resolve(requires as PermissionKey);
      const bothScoped =
        kind === 'scoped' && PERMISSIONS[requires as PermissionKey].kind === 'scoped';
      if (base === 'none') scope = 'none';
      else if (bothScoped) scope = minScope(scope, base);
    }
    return (out[key] = scope);
  };
  PERMISSION_KEYS.forEach(resolve);
  return out;
}

export const grantList = (raw: Grants) =>
  Object.entries(resolveGrants(raw))
    .filter(([, scope]) => scope !== 'none')
    .map(([permission, scope]) => ({ permission: permission as PermissionKey, scope }));
