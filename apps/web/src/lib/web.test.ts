import { describe, expect, it } from 'vitest';
import { isValidCsrf } from './csrf';
import { safeReturnTo } from './return-to';

describe('safeReturnTo', () => {
  it('acepta rutas internas y conserva query', () => {
    expect(safeReturnTo('/home')).toBe('/home');
    expect(safeReturnTo('/contacts?q=ana#x')).toBe('/contacts?q=ana#x');
  });

  it('rechaza redirecciones abiertas y rutas del BFF', () => {
    for (const bad of [
      'https://evil.test',
      '//evil.test',
      '/\\evil.test',
      'home',
      '/auth/logout',
      '/api/me',
      '',
      null,
    ]) {
      expect(safeReturnTo(bad)).toBe('/home');
    }
  });
});

describe('isValidCsrf', () => {
  const base = 'http://localhost:3000';
  it('exige token igual y mismo origen', () => {
    expect(isValidCsrf({ expected: 'abc', received: 'abc', origin: base, baseUrl: base })).toBe(
      true,
    );
    expect(isValidCsrf({ expected: 'abc', received: 'abc', origin: null, baseUrl: base })).toBe(
      true,
    );
    expect(isValidCsrf({ expected: 'abc', received: 'abd', origin: base, baseUrl: base })).toBe(
      false,
    );
    expect(isValidCsrf({ expected: 'abc', received: null, origin: base, baseUrl: base })).toBe(
      false,
    );
    expect(
      isValidCsrf({ expected: 'abc', received: 'abc', origin: 'http://evil.test', baseUrl: base }),
    ).toBe(false);
  });
});
