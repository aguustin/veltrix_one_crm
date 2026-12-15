import { v7 as uuidv7, validate as uuidValidate, version as uuidVersion } from 'uuid';

/**
 * Identificador de entidades del CRM: UUIDv7 (ordenable por tiempo, generado en la aplicación).
 * Ver docs/modelo-datos.md §1.1.
 */
export function newId(): string {
  return uuidv7();
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && uuidValidate(value);
}

export function isUuidV7(value: unknown): value is string {
  return isUuid(value) && uuidVersion(value) === 7;
}
