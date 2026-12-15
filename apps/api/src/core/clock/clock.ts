import { systemClock, type Clock } from '@crm/shared';

export const CLOCK = Symbol('CLOCK');
export const clockProvider = { provide: CLOCK, useValue: systemClock satisfies Clock };
