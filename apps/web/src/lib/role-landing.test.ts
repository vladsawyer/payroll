// Pure-function tests for the post-login landing + rate-limit copy. Migrated to
// the apps/web vitest runner (payroll-2s0) from the interim `bun:test` shim.
import { describe, expect, test } from 'vitest';
import { defaultLandingForRole, landingTargetForRole, rateLimitMessage } from './role-landing';

describe('landingTargetForRole', () => {
  test('maps each role to its intended landing', () => {
    expect(landingTargetForRole('curator')).toBe('/payments');
    expect(landingTargetForRole('fd')).toBe('/dashboard');
    expect(landingTargetForRole('docrole')).toBe('/doc-tasks');
  });

  test('unknown / undefined → docrole home (/doc-tasks)', () => {
    expect(landingTargetForRole(undefined)).toBe('/doc-tasks');
    expect(landingTargetForRole(null)).toBe('/doc-tasks');
    expect(landingTargetForRole('superuser')).toBe('/doc-tasks');
  });
});

describe('defaultLandingForRole', () => {
  test('per-role home — routes now all exist', () => {
    expect(defaultLandingForRole('curator')).toBe('/payments');
    expect(defaultLandingForRole('fd')).toBe('/dashboard');
    expect(defaultLandingForRole('docrole')).toBe('/doc-tasks');
  });

  test('unknown → docrole home', () => {
    expect(defaultLandingForRole(undefined)).toBe('/doc-tasks');
  });
});

describe('rateLimitMessage', () => {
  test('Retry-After 900 → 15 минут', () => {
    expect(rateLimitMessage(900)).toBe('Слишком много попыток входа. Попробуйте через 15 мин.');
  });

  test('ceils partial minutes', () => {
    expect(rateLimitMessage(61)).toBe('Слишком много попыток входа. Попробуйте через 2 мин.');
  });

  test('absent / invalid header → несколько минут fallback', () => {
    expect(rateLimitMessage(null)).toBe(
      'Слишком много попыток входа. Попробуйте через несколько минут.'
    );
    expect(rateLimitMessage(0)).toBe(
      'Слишком много попыток входа. Попробуйте через несколько минут.'
    );
  });
});
