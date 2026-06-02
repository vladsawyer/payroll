import { describe, expect, test } from 'bun:test';
import { displayPerformer } from './performer-display';

/**
 * payroll-2pp / M1 — the performer display coalesce. RU `full_name` →
 * US `us_full_name` → US `org_name` → null. Mirrors the directory order and
 * keeps the graceful "—" fallback (null only when ALL are empty).
 */
describe('displayPerformer', () => {
  test('RU block: full_name wins', () => {
    expect(displayPerformer({ fullName: 'Анна', usFullName: 'X', orgName: 'Y' })).toBe('Анна');
  });

  test('US individual: us_full_name when full_name null', () => {
    expect(displayPerformer({ fullName: null, usFullName: 'John', orgName: 'Acme' })).toBe('John');
  });

  test('US org: org_name when both names null', () => {
    expect(displayPerformer({ fullName: null, usFullName: null, orgName: 'Acme Org' })).toBe(
      'Acme Org'
    );
  });

  test('all empty → null (caller renders "—")', () => {
    expect(displayPerformer({ fullName: null, usFullName: null, orgName: null })).toBeNull();
    expect(displayPerformer({})).toBeNull();
  });

  test('empty string is falsy → falls through (not a blank label)', () => {
    expect(displayPerformer({ fullName: '', usFullName: 'John' })).toBe('John');
  });
});
