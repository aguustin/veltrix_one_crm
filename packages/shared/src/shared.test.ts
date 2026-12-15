import { describe, expect, it } from 'vitest';
import { FixedClock, InvalidCursorError, decodeCursor, isUuidV7, newId, toPage } from './index';

describe('newId', () => {
  it('genera UUIDv7 ordenables por tiempo', () => {
    const a = newId();
    const b = newId();
    expect(isUuidV7(a)).toBe(true);
    expect(a < b).toBe(true);
  });
});

describe('FixedClock', () => {
  it('avanza de forma controlada', () => {
    const clock = new FixedClock('2026-03-01T00:00:00.000Z');
    clock.advance(60_000);
    expect(clock.now().toISOString()).toBe('2026-03-01T00:01:00.000Z');
  });
});

describe('cursores', () => {
  const rows = [1, 2, 3, 4, 5].map((n) => ({ id: `id-${n}`, n }));

  it('arma la página y el cursor siguiente', () => {
    const page = toPage(rows.slice(0, 3), 2, 'n:asc', (r) => [r.n, r.id]);
    expect(page.items).toHaveLength(2);
    expect(page.nextCursor).not.toBeNull();
    const decoded = decodeCursor(page.nextCursor!, 'n:asc');
    expect(decoded.k).toEqual([2, 'id-2']);
  });

  it('no devuelve cursor en la última página', () => {
    const page = toPage(rows.slice(0, 2), 2, 'n:asc', (r) => [r.n, r.id]);
    expect(page.nextCursor).toBeNull();
  });

  it('rechaza cursores de otro orden o corruptos', () => {
    const page = toPage(rows.slice(0, 3), 2, 'n:asc', (r) => [r.n, r.id]);
    expect(() => decodeCursor(page.nextCursor!, 'n:desc')).toThrow(InvalidCursorError);
    expect(() => decodeCursor('no-es-un-cursor', 'n:asc')).toThrow(InvalidCursorError);
  });
});
