import type { AutomationAction, AutomationEntity, PermissionKey } from '@crm/contracts';

const RESOURCE = {
  lead: 'leads',
  party: 'customers',
  opportunity: 'opportunities',
  service: 'services',
} as const satisfies Record<AutomationEntity, string>;

export const viewPermission = (entity: AutomationEntity): PermissionKey =>
  `${RESOURCE[entity]}.view` as PermissionKey;

/**
 * Permisos que necesita el creador de la regla para cada acción (docs/arquitectura.md §9): una regla
 * no hace lo que su creador no puede. Se validan al guardar y antes de cada ejecución.
 */
export function actionPermissions(
  entity: AutomationEntity,
  action: AutomationAction,
): PermissionKey[] {
  const r = RESOURCE[entity];
  const view = viewPermission(entity);
  switch (action.type) {
    case 'create_task':
      return [
        view,
        'activities.create',
        ...(action.assignee === 'member' ? (['activities.assign'] as const) : []),
      ];
    case 'assign_owner':
      return [view, `${r}.assign` as PermissionKey];
    case 'set_field':
    case 'add_tag':
    case 'remove_tag':
    case 'enroll_sequence':
    case 'unenroll_sequence':
      return [view, `${r}.edit` as PermissionKey];
    case 'notify':
      return [view];
    case 'send_email':
      return [view, 'communication.send'];
    case 'start_renewal':
      return [view, 'services.edit', 'opportunities.create'];
  }
}

/** Permisos que se ejercen sobre el registro (con su alcance), no sólo como bandera. */
export function recordPermissions(
  entity: AutomationEntity,
  action: AutomationAction,
): PermissionKey[] {
  const r = RESOURCE[entity];
  return actionPermissions(entity, action).filter((p) => p.startsWith(`${r}.`));
}
