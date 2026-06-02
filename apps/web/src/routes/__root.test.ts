/**
 * Chrome ownership guard (payroll-cjl). The marketing `<Header/>` renders ONLY on
 * public routes; authenticated routes own their chrome via the sidebar shell, so
 * the header must not double-render there.
 */
import { describe, expect, it } from 'vitest';
import { isPublicPath } from './__root';

describe('isPublicPath', () => {
  it('is true for the public marketing / auth routes', () => {
    for (const p of [
      '/',
      '/login',
      '/register',
      '/forgot-password',
      '/reset-password',
      '/invite/accept',
    ]) {
      expect(isPublicPath(p)).toBe(true);
    }
  });

  it('is false for authenticated routes (no double chrome)', () => {
    for (const p of [
      '/dashboard',
      '/payments',
      '/payments/summary',
      '/doc-tasks',
      '/admin/users',
      '/rates',
      '/performers',
      '/contractors',
    ]) {
      expect(isPublicPath(p)).toBe(false);
    }
  });
});
