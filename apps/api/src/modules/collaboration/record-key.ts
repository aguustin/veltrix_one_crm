/**
 * Registro al que se vincula una nota, un archivo, una etiqueta, un dato de contacto o una entrada de
 * la línea de tiempo: un cliente, un lead o una oportunidad (docs/modelo-datos.md §1.3).
 */
export type RecordKind = 'party' | 'lead' | 'opportunity';
export interface RecordRef {
  kind: RecordKind;
  id: string;
}

type LinkColumn = { partyId: string } | { leadId: string } | { opportunityId: string };

/** Columna del vínculo que corresponde al registro. */
export const linkColumn = (ref: RecordRef): LinkColumn =>
  ref.kind === 'party'
    ? { partyId: ref.id }
    : ref.kind === 'lead'
      ? { leadId: ref.id }
      : { opportunityId: ref.id };

export const partyRef = (id: string) => ({ kind: 'party', id }) satisfies RecordRef;
export const leadRef = (id: string) => ({ kind: 'lead', id }) satisfies RecordRef;
export const opportunityRef = (id: string) => ({ kind: 'opportunity', id }) satisfies RecordRef;

const idsOf = (refs: RecordRef[], kind: RecordKind) =>
  refs.filter((r) => r.kind === kind).map((r) => r.id);

/** Destinatarios de una entrada de la línea de tiempo. */
export const timelineTargets = (
  refs: RecordRef[],
): { partyIds: string[]; leadIds: string[]; opportunityIds: string[] } => ({
  partyIds: idsOf(refs, 'party'),
  leadIds: idsOf(refs, 'lead'),
  opportunityIds: idsOf(refs, 'opportunity'),
});

export interface RecordLink {
  partyId: string | null;
  leadId: string | null;
  opportunityId: string | null;
}

/** Registros de una lista de vínculos (nota, archivo, actividad). */
export const linkRefs = (links: RecordLink[]): RecordRef[] =>
  links.flatMap((l): RecordRef[] =>
    l.partyId
      ? [partyRef(l.partyId)]
      : l.leadId
        ? [leadRef(l.leadId)]
        : l.opportunityId
          ? [opportunityRef(l.opportunityId)]
          : [],
  );
