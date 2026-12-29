import { API_RESOURCES, PERMISSIONS, type ApiResource, type PermissionKey } from '@crm/contracts';
import type { AccessRule } from '../../core/auth/access.decorators';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const isApiResource = (r: string): r is ApiResource =>
  (API_RESOURCES as readonly string[]).includes(r);

/** La escritura incluye la lectura. */
export function hasApiScope(
  scopes: readonly string[],
  resource: ApiResource,
  mode: 'read' | 'write',
): boolean {
  return (
    scopes.includes(`${resource}.write`) || (mode === 'read' && scopes.includes(`${resource}.read`))
  );
}

/**
 * E14 (D24): si un cliente de API puede entrar a la ruta. Es un filtro previo: después se aplican
 * igual el rol de su cuenta técnica y el alcance sobre cada registro.
 * - Sólo los módulos de `API_RESOURCES`; nada de configuración, administración ni perfil.
 * - GET (o un POST marcado como consulta) pide lectura; el resto, escritura.
 * - Exportar e importar quedan fuera: la API se recorre con paginación.
 */
export function apiRouteAllowed(input: {
  rule: AccessRule;
  mark: 'read' | 'read-action' | undefined;
  method: string;
  scopes: readonly string[];
}): boolean {
  const { rule, mark, scopes } = input;
  if (rule === 'any-member') return mark === 'read' && scopes.length > 0;
  const mode =
    mark === 'read-action' || READ_METHODS.has(input.method.toUpperCase()) ? 'read' : 'write';
  return rule.anyOf.some((key: PermissionKey) => {
    if (key.endsWith('.export') || key.endsWith('.import')) return false;
    const resource = PERMISSIONS[key].resource;
    return isApiResource(resource) && hasApiScope(scopes, resource, mode);
  });
}
