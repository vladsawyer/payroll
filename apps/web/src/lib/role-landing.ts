import type { Role } from '@payrollinc/shared';

/**
 * Per-role default landing route after login (F-01).
 *
 * curator → /payments, fd → /dashboard, docrole → /performers, and any
 * unknown/undefined role falls back to /dashboard.
 *
 * NOTE: `/payments` and `/performers` are file-routes created by LATER epics and
 * do not exist in routeTree.gen.ts yet. To keep this mergeable before those
 * epics land (and avoid typegen failures on `navigate({ to })`), unregistered
 * targets fall back to `/dashboard`. Once those routes exist, drop them from
 * UNROUTED below and the role split takes effect with no other change here.
 */

const ROLE_LANDING: Record<Role, string> = {
  curator: '/payments',
  fd: '/dashboard',
  docrole: '/performers',
};

const DEFAULT_LANDING = '/dashboard';

// Targets not yet registered as file-routes — fall back to /dashboard until the
// owning epics add them. Remove an entry here when its route lands.
const UNROUTED = new Set<string>(['/payments', '/performers']);

/** The role-specific landing target (independent of route registration). */
export function landingTargetForRole(role: string | null | undefined): string {
  if (role && role in ROLE_LANDING) {
    return ROLE_LANDING[role as Role];
  }
  return DEFAULT_LANDING;
}

/**
 * The route to actually navigate to: the role target, downgraded to /dashboard
 * when that target route is not yet registered.
 */
export function defaultLandingForRole(role: string | null | undefined): string {
  const target = landingTargetForRole(role);
  return UNROUTED.has(target) ? DEFAULT_LANDING : target;
}

/**
 * Format a `Retry-After` (seconds) into the ru-RU lockout message shown in the
 * login Alert on a 429. Absent/invalid header → the «несколько минут» fallback.
 */
export function rateLimitMessage(retryAfterSeconds: number | null | undefined): string {
  if (retryAfterSeconds && Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0) {
    const minutes = Math.ceil(retryAfterSeconds / 60);
    return `Слишком много попыток входа. Попробуйте через ${minutes} мин.`;
  }
  return 'Слишком много попыток входа. Попробуйте через несколько минут.';
}
