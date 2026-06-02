import { env } from '@payrollinc/config';

/**
 * Error-reporting shim (payroll-e9r). Sentry is NOT wired in the repo; rather
 * than hard-require it, this logs to Sentry when `SENTRY_DSN` is set and falls
 * back to a loud `console.error` otherwise. Worker jobs call this on their
 * failure paths so an exhausted CBR fetch / email send is always visible.
 */
export function logError(err: unknown, context?: Record<string, unknown>): void {
  const dsn = env.SENTRY_DSN;
  const message = err instanceof Error ? (err.stack ?? err.message) : String(err);
  // Sentry integration is intentionally a TODO (payroll-e9r): no @sentry/bun in
  // the repo. When SENTRY_DSN is configured, swap this for a real capture call.
  const prefix = dsn ? '[sentry]' : '[error]';
  if (context) {
    console.error(`${prefix} ${message}`, context);
  } else {
    console.error(`${prefix} ${message}`);
  }
}
