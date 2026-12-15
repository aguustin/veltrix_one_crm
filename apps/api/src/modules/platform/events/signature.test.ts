import { describe, expect, it } from 'vitest';
import { signPayload, verifySignature } from './signature';

const SECRET = 'test-secret-0123456789';
const BODY = '{"id":"evt_1"}';
const NOW = 1_800_000_000;

describe('firma de eventos de plataforma', () => {
  it('acepta una firma válida dentro de la tolerancia', () => {
    expect(verifySignature(signPayload(SECRET, BODY, NOW - 10), BODY, SECRET, 300, NOW)).toBe(true);
  });

  it('rechaza cuerpo alterado, secreto incorrecto, fuera de tolerancia o encabezado ausente', () => {
    const header = signPayload(SECRET, BODY, NOW);
    expect(verifySignature(header, '{"id":"evt_2"}', SECRET, 300, NOW)).toBe(false);
    expect(verifySignature(header, BODY, 'other-secret-0123456', 300, NOW)).toBe(false);
    expect(verifySignature(header, BODY, SECRET, 300, NOW + 301)).toBe(false);
    expect(verifySignature(undefined, BODY, SECRET, 300, NOW)).toBe(false);
    expect(verifySignature('t=abc,v1=zz', BODY, SECRET, 300, NOW)).toBe(false);
  });

  it('admite varias firmas v1 (rotación de secretos)', () => {
    const valid = signPayload(SECRET, BODY, NOW).split(',')[1];
    expect(verifySignature(`t=${NOW},v1=${'0'.repeat(64)},${valid}`, BODY, SECRET, 300, NOW)).toBe(
      true,
    );
  });
});
