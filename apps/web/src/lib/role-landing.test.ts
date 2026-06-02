// NOTE: vitest is not yet set up in apps/web (epic payroll-0tg / payroll-2s0).
// These are pure-function tests written runner-agnostic via `bun:test` so they
// can be verified now and migrated to vitest when the web runner lands.
import { describe, expect, test } from 'bun:test';
import { defaultLandingForRole, landingTargetForRole, rateLimitMessage } from './role-landing';

describe('landingTargetForRole', () => {
  test('maps each role to its intended landing', () => {
    expect(landingTargetForRole('curator')).toBe('/payments');
    expect(landingTargetForRole('fd')).toBe('/dashboard');
    expect(landingTargetForRole('docrole')).toBe('/performers');
  });

  test('unknown / undefined → /dashboard', () => {
    expect(landingTargetForRole(undefined)).toBe('/dashboard');
    expect(landingTargetForRole(null)).toBe('/dashboard');
    expect(landingTargetForRole('superuser')).toBe('/dashboard');
  });
});

describe('defaultLandingForRole (route-registration aware)', () => {
  test('fd → /dashboard (route exists)', () => {
    expect(defaultLandingForRole('fd')).toBe('/dashboard');
  });

  test('curator/docrole downgrade to /dashboard until their routes exist', () => {
    // /payments and /performers are not yet registered file-routes.
    expect(defaultLandingForRole('curator')).toBe('/dashboard');
    expect(defaultLandingForRole('docrole')).toBe('/dashboard');
  });

  test('unknown → /dashboard', () => {
    expect(defaultLandingForRole(undefined)).toBe('/dashboard');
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
