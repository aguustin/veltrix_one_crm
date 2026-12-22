import type { CustomFieldDto, CustomerRef, MemberRef } from '@crm/contracts';

type RefType = 'member' | 'record_ref';

/** Ids que nombran los campos de persona o de registro en los valores dados. */
export const referencedIds = (
  definitions: CustomFieldDto[],
  values: Record<string, unknown>[],
  type: RefType,
): string[] =>
  values.flatMap((v) =>
    definitions
      .filter((d) => d.fieldType === type && typeof v[d.key] === 'string')
      .map((d) => v[d.key] as string),
  );

/** Nombres de los usuarios y clientes que aparecen en los campos de un registro. */
export function customRefs(
  definitions: CustomFieldDto[],
  values: Record<string, unknown>,
  members: Map<string, MemberRef>,
  customers: Map<string, CustomerRef>,
): { members: Record<string, MemberRef>; customers: Record<string, CustomerRef> } {
  const pick = <T>(type: RefType, from: Map<string, T>) =>
    Object.fromEntries(
      referencedIds(definitions, [values], type).flatMap((id) => {
        const found = from.get(id);
        return found ? [[id, found] as const] : [];
      }),
    );
  return { members: pick('member', members), customers: pick('record_ref', customers) };
}
