import type {
  ActivityDirection,
  ActivityDto,
  ActivityPriority,
  ActivityType,
  CustomerDto,
  CustomerRef,
  ParticipantInput,
  Recurrence,
  RichTextNode,
} from '@crm/contracts';
import { addDays } from '@crm/shared/time';
import { shownAt, toInstant, toLocal, zoneOf } from '@/lib/activities';

export interface NamedRecord {
  id: string;
  name: string;
}
export interface ParticipantDraft {
  key: string;
  name: string;
  input: ParticipantInput;
}

/** Lo que se edita en el formulario. La fecha y la hora van separadas, en la zona del usuario. */
export interface Draft {
  type: ActivityType;
  /** Registra algo que ya ocurrió, en lugar de programarlo. */
  logged: boolean;
  subject: string;
  date: string;
  time: string;
  allDay: boolean;
  duration: string;
  direction: ActivityDirection;
  location: string;
  outcomeId: string | null;
  owner: NamedRecord;
  customers: NamedRecord[];
  leads: NamedRecord[];
  opportunities: NamedRecord[];
  participants: ParticipantDraft[];
  reminders: number[];
  description: RichTextNode | null;
  categoryId: string | null;
  priority: ActivityPriority;
  recurrence: Recurrence | null;
}

export interface DraftDefaults {
  me: NamedRecord;
  timezone: string;
  now: Date;
  reminder: number | null | undefined;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Fecha y hora que se proponen: ahora si ya ocurrió, o la próxima hora en punto. */
export function suggestedTime(
  type: ActivityType,
  logged: boolean,
  { now, timezone }: DraftDefaults,
): Pick<Draft, 'date' | 'time' | 'allDay'> {
  const local = toLocal(now.toISOString(), timezone);
  if (logged) return { ...local, allDay: false };
  if (type === 'task') return { date: addDays(local.date, 1), time: '', allDay: true };
  const hour = Number(local.time.slice(0, 2)) + 1;
  return hour > 23
    ? { date: addDays(local.date, 1), time: '09:00', allDay: false }
    : { date: local.date, time: `${pad(hour)}:00`, allDay: false };
}

export const defaultReminders = (allDay: boolean, reminder: number | null | undefined): number[] =>
  reminder === null || reminder === undefined ? [] : [allDay ? 0 : reminder];

export function blankDraft(initial: Partial<Draft>, defaults: DraftDefaults): Draft {
  const type = initial.type ?? 'task';
  const logged = type !== 'task' && (initial.logged ?? false);
  const when = suggestedTime(type, logged, defaults);
  const draft: Draft = {
    subject: '',
    ...when,
    duration: type === 'meeting' ? '60' : '',
    direction: 'outbound',
    location: '',
    outcomeId: null,
    owner: defaults.me,
    customers: [],
    leads: [],
    opportunities: [],
    participants: [],
    reminders: [],
    description: null,
    categoryId: null,
    priority: 'normal',
    recurrence: null,
    ...initial,
    type,
    logged,
  };
  if (!initial.reminders) draft.reminders = defaultReminders(draft.allDay, defaults.reminder);
  return draft;
}

export function draftOf(a: ActivityDto, timezone: string): Draft {
  const at = shownAt(a);
  return {
    type: a.type,
    logged: a.status === 'completed',
    subject: a.subject,
    ...(at ? toLocal(at, zoneOf(a, timezone)) : { date: '', time: '' }),
    allDay: a.allDay,
    duration: a.durationMinutes ? String(a.durationMinutes) : '',
    direction: a.direction ?? 'outbound',
    location: a.location ?? '',
    outcomeId: a.outcomeId,
    owner: a.owner,
    customers: a.customers,
    leads: a.leads,
    opportunities: a.opportunities,
    participants: a.participants.map((p) => ({
      key: p.id,
      name: p.member?.name ?? p.person?.name ?? p.email ?? '',
      input: p.member
        ? { memberId: p.member.id }
        : p.person
          ? { personId: p.person.id }
          : { email: p.email ?? '' },
    })),
    reminders: a.reminders,
    description: a.description,
    categoryId: a.categoryId,
    priority: a.priority,
    recurrence: a.recurrence,
  };
}

const DEFAULT_TIME = '09:00';

/** Cuerpo común del alta y la edición. `zone`: la de la actividad si es de día completo. */
export function toBody(d: Draft, zone: string) {
  const isTimed = d.type === 'call' || d.type === 'meeting';
  return {
    subject: d.subject.trim(),
    at: d.date ? toInstant(d.date, d.allDay ? '00:00' : d.time || DEFAULT_TIME, zone) : null,
    durationMinutes: isTimed && d.duration && !d.allDay ? Number(d.duration) : null,
    direction: d.type === 'call' || d.type === 'email' ? d.direction : null,
    location: d.type === 'meeting' ? d.location.trim() || null : null,
    customerIds: d.customers.map((c) => c.id),
    leadIds: d.leads.map((c) => c.id),
    opportunityIds: d.opportunities.map((c) => c.id),
    participants: d.participants.map((p) => p.input),
    description: d.description,
    categoryId: d.categoryId,
    ...(isTimed && d.logged ? { outcomeId: d.outcomeId } : {}),
    ...(d.logged
      ? {}
      : {
          allDay: d.allDay,
          ownerId: d.owner.id,
          priority: d.priority,
          reminders: d.date ? d.reminders : [],
        }),
  };
}

/** El registro y, si es una persona, también su empresa principal (docs/ux-ui.md §6.4). */
export const linksOf = (
  customer: Pick<CustomerDto, 'id' | 'name' | 'kind' | 'primaryCompany'>,
): NamedRecord[] => {
  const company: CustomerRef | null | undefined =
    customer.kind === 'person' ? customer.primaryCompany : null;
  return [
    { id: customer.id, name: customer.name },
    ...(company && !company.restricted ? [{ id: company.id, name: company.name }] : []),
  ];
};
