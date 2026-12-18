import type { CustomerDto, PartyKind } from '@crm/contracts';

/** Registro dueño de notas, archivos, actividades y línea de tiempo: cliente, lead u oportunidad. */
export interface RecordTarget {
  type: 'customer' | 'lead' | 'opportunity';
  id: string;
  name: string;
  /** Puede agregar notas y archivos. */
  canEdit: boolean;
  /** Sólo clientes: persona o empresa. */
  kind?: PartyKind;
}

const COLLECTION = { customer: 'customers', lead: 'leads', opportunity: 'opportunities' } as const;

/** Ruta de la API del registro: `customers/:id`, `leads/:id` u `opportunities/:id`. */
export const recordPath = (r: Pick<RecordTarget, 'type' | 'id'>) => `${COLLECTION[r.type]}/${r.id}`;

/** Prefijo de las consultas en caché del registro. */
export const recordKey = (r: Pick<RecordTarget, 'type' | 'id'>) => [r.type, r.id];

export const customerTarget = (
  c: Pick<CustomerDto, 'id' | 'name' | 'kind'> & { can: { edit: boolean } },
): RecordTarget => ({
  type: 'customer',
  id: c.id,
  name: c.name,
  canEdit: c.can.edit,
  kind: c.kind,
});

/** Sólo para leer o refrescar: no hace falta el resto. */
export const customerRef = (id: string): Pick<RecordTarget, 'type' | 'id'> => ({
  type: 'customer',
  id,
});
