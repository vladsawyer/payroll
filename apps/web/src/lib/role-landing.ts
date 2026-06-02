/**
 * Post-login landing + login-screen rate-limit copy (F-01).
 *
 * The per-role landing routes now all exist in routeTree.gen.ts (curator
 * /payments, fd /dashboard, docrole /doc-tasks), so the landing map is the single
 * canonical one owned by `lib/nav.ts` (payroll-cjl) — re-exported here so the
 * login / invite redirect sites keep their import. `landingTargetForRole` is an
 * alias kept for any caller that wants the raw target.
 */
export { defaultLandingForRole, defaultLandingForRole as landingTargetForRole } from './nav';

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
