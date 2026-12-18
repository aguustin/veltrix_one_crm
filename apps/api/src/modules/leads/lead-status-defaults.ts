import type { LeadStatusCategory, LeadStatusDto } from '@crm/contracts';
import type { LeadStatus } from '@crm/db';
import { newId } from '@crm/shared';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';

/** Estados iniciales (docs/producto.md M03). También los crea la migración de E4. */
export const DEFAULT_LEAD_STATUSES: {
  name: { es: string; en: string };
  category: LeadStatusCategory;
  color: string;
}[] = [
  { name: { es: 'Nuevo', en: 'New' }, category: 'open', color: 'blue' },
  { name: { es: 'Pendiente de contacto', en: 'To contact' }, category: 'open', color: 'cyan' },
  { name: { es: 'En contacto', en: 'Contacted' }, category: 'open', color: 'violet' },
  { name: { es: 'Calificado', en: 'Qualified' }, category: 'qualified', color: 'teal' },
  { name: { es: 'Convertido', en: 'Converted' }, category: 'converted', color: 'olive' },
  { name: { es: 'Descartado', en: 'Disqualified' }, category: 'disqualified', color: 'gray' },
];

export const toStatusDto = (s: LeadStatus): LeadStatusDto => ({
  id: s.id,
  name: s.name as LeadStatusDto['name'],
  category: s.category,
  sort: s.sort,
  isDefault: s.isDefault,
  color: s.color as LeadStatusDto['color'],
  isSystem: s.isSystem,
  isArchived: s.archivedAt !== null,
  version: s.version,
});

/** Crea los estados iniciales si la organización no tiene ninguno. Idempotente. */
export async function ensureLeadStatuses(tx: Tx): Promise<void> {
  if ((await tx.leadStatus.count()) > 0) return;
  const organizationId = currentOrganizationId();
  await tx.leadStatus.createMany({
    data: DEFAULT_LEAD_STATUSES.map((s, i) => ({
      id: newId(),
      organizationId,
      name: s.name,
      category: s.category,
      color: s.color,
      sort: i + 1,
      isDefault: i === 0,
      isSystem: true,
    })),
  });
}
