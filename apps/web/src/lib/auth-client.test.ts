/**
 * getRole (payroll-cjl). Reads the single `role` field off the Better Auth
 * session, defaulting to `docrole` (rbac.md §2.5) for missing / unknown roles.
 */
import { describe, expect, it } from 'vitest';
import { getRole } from './auth-client';

describe('getRole', () => {
  it('reads the single role field', () => {
    expect(getRole({ user: { role: 'curator' } })).toBe('curator');
    expect(getRole({ user: { role: 'fd' } })).toBe('fd');
    expect(getRole({ user: { role: 'docrole' } })).toBe('docrole');
  });

  it('falls back to docrole for missing / unknown', () => {
    expect(getRole(null)).toBe('docrole');
    expect(getRole({})).toBe('docrole');
    expect(getRole({ user: {} })).toBe('docrole');
    expect(getRole({ user: { role: 'admin' } })).toBe('docrole');
  });
});
