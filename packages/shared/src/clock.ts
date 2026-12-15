/**
 * Reloj inyectable. El código de dominio nunca llama a `new Date()` directamente:
 * recibe un Clock, lo que permite pruebas deterministas (vencimientos, estancadas, DST).
 */
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = {
  now: () => new Date(),
};

/** Reloj controlable para pruebas. */
export class FixedClock implements Clock {
  private current: Date;

  constructor(initial: Date | string = '2026-01-01T12:00:00.000Z') {
    this.current = new Date(initial);
  }

  now(): Date {
    return new Date(this.current);
  }

  set(value: Date | string): void {
    this.current = new Date(value);
  }

  advance(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }
}
