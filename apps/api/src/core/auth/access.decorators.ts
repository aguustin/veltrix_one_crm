import { SetMetadata } from '@nestjs/common';
import type { PermissionKey } from '@crm/contracts';

export const ACCESS_RULE = 'crm:access-rule';
export type AccessRule = { anyOf: PermissionKey[] } | 'any-member';

/**
 * Toda ruta no pública declara su regla de acceso; sin regla, AccessGuard la deniega.
 * Para acciones sobre registros, además, el servicio evalúa el alcance con `AccessService.assert`.

 * Con varios permisos, basta con tener uno.
 */
export const RequirePermission = (...anyOf: [PermissionKey, ...PermissionKey[]]) =>
  SetMetadata(ACCESS_RULE, { anyOf } satisfies AccessRule);

/** Cualquier miembro activo, incluso sin rol del CRM (perfil propio, preferencias). */
export const AnyMember = () => SetMetadata(ACCESS_RULE, 'any-member' satisfies AccessRule);

export const API_CLIENT_ACCESS = 'crm:api-client-access';

/**
 * E14 (D24): ruta de `AnyMember` que también pueden usar los clientes de API (listas de valores,
 * formularios). Alcanza con cualquier alcance de lectura. Las demás rutas de `AnyMember` (perfil,
 * preferencias, notificaciones) les quedan cerradas.
 */
export const ForApiClients = () => SetMetadata(API_CLIENT_ACCESS, 'read');

/** POST que sólo consulta (p. ej. `/query`): para un cliente de API pide alcance de lectura. */
export const ReadOnlyAction = () => SetMetadata(API_CLIENT_ACCESS, 'read-action');
