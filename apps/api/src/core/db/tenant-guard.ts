import { ORGANIZATION_ROOT_MODEL, SYSTEM_MODELS, TENANT_MODELS_BY_ORGANIZATION_ID } from '@crm/db';

/**
 * Barrera 1 del aislamiento multi-tenant (docs/arquitectura.md §7): inyecta la organización del
 * contexto en cada operación de Prisma y falla cerrado. La barrera 2 es RLS en PostgreSQL.
 */
export class TenantGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TenantGuardError';
  }
}

const WHERE_OPS = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'update',
  'updateMany',
  'updateManyAndReturn',
  'upsert',
  'delete',
  'deleteMany',
  'aggregate',
  'groupBy',
  'count',
]);
const CREATE_OPS = new Set(['create', 'createMany', 'createManyAndReturn']);
const UPDATE_DATA_OPS = new Set(['update', 'updateMany', 'updateManyAndReturn']);

type Args = Record<string, unknown>;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function assertSame(field: string, value: unknown, org: string, model: string): void {
  if (value === undefined) return;
  if (value !== org) {
    throw new TenantGuardError(`${model}.${field} no coincide con la organización del contexto`);
  }
}

function guardWhere(
  where: unknown,
  field: string,
  org: string,
  model: string,
): Record<string, unknown> {
  const w = isRecord(where) ? { ...where } : {};
  assertSame(field, w[field], org, model);
  // Claves únicas compuestas (p. ej. organizationId_platformUserId) también se validan.
  for (const value of Object.values(w)) {
    if (isRecord(value) && field in value) assertSame(field, value[field], org, model);
  }
  w[field] = org;
  return w;
}

function guardData(
  data: unknown,
  field: string,
  org: string,
  model: string,
  setIfMissing: boolean,
): unknown {
  if (Array.isArray(data)) return data.map((d) => guardData(d, field, org, model, setIfMissing));
  if (!isRecord(data)) return data;
  assertSame(field, data[field], org, model);
  return setIfMissing ? { ...data, [field]: org } : data;
}

export function applyTenantGuard(
  model: string | undefined,
  operation: string,
  args: Args | undefined,
  organizationId: string | undefined,
): Args | undefined {
  if (!model) return args; // operaciones crudas: las cubre RLS
  if (SYSTEM_MODELS.has(model)) return args;

  let field: string;
  if (TENANT_MODELS_BY_ORGANIZATION_ID.has(model)) field = 'organizationId';
  else if (model === ORGANIZATION_ROOT_MODEL) field = 'id';
  else throw new TenantGuardError(`Modelo sin clasificar para multi-tenancy: ${model}`);

  if (!organizationId) {
    throw new TenantGuardError(`Operación ${model}.${operation} sin organización en contexto`);
  }

  const next: Args = { ...(args ?? {}) };
  if (WHERE_OPS.has(operation)) next.where = guardWhere(next.where, field, organizationId, model);
  if (CREATE_OPS.has(operation))
    next.data = guardData(next.data, field, organizationId, model, true);
  if (UPDATE_DATA_OPS.has(operation))
    next.data = guardData(next.data, field, organizationId, model, false);
  if (operation === 'upsert') {
    next.create = guardData(next.create, field, organizationId, model, true);
    next.update = guardData(next.update, field, organizationId, model, false);
  }
  return next;
}
