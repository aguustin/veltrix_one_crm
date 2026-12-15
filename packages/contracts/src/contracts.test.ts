import { describe, expect, it } from 'vitest';
import { PlatformEventEnvelopeSchema, UpdatePreferencesSchema, problemType } from './index';

describe('UpdatePreferencesSchema', () => {
  it('acepta cambios parciales válidos', () => {
    expect(UpdatePreferencesSchema.parse({ theme: 'dark' })).toEqual({ theme: 'dark' });
  });

  it('rechaza objetos vacíos y campos desconocidos', () => {
    expect(UpdatePreferencesSchema.safeParse({}).success).toBe(false);
    expect(UpdatePreferencesSchema.safeParse({ theme: 'dark', foo: 1 }).success).toBe(false);
  });

  it('rechaza idiomas no soportados', () => {
    expect(UpdatePreferencesSchema.safeParse({ locale: 'fr' }).success).toBe(false);
  });
});

describe('PlatformEventEnvelopeSchema', () => {
  it('aplica valores por defecto', () => {
    const parsed = PlatformEventEnvelopeSchema.parse({
      id: 'evt_1',
      type: 'product.enabled',
      occurredAt: '2026-01-01T00:00:00.000Z',
      organizationId: 'org_acme',
    });
    expect(parsed.data).toEqual({});
    expect(parsed.specVersion).toBe('1');
  });
});

describe('problemType', () => {
  it('genera un URN estable', () => {
    expect(problemType('not_found')).toBe('urn:veltrix:crm:error:not_found');
  });
});
