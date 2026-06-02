import { logError } from '../../lib/log-error';
import { processEmailQueue, purgeOldNotifications } from '../../services/notifications';

/**
 * Email/notification worker tick (payroll-e9r / payroll-52k, G-16 / F-37).
 *
 * This is a thin HOST over the existing notifications service — it does NOT
 * reimplement the queue. `processEmailQueue` is best-effort with its own 3x
 * backoff and NEVER rolls back the originating business tx (a send failure marks
 * the row `failed`/`pending` and is retried next tick). `purgeOldNotifications`
 * hard-deletes rows past the 30-day retention window (INV-38).
 *
 * Wrapped in try/catch so a transient DB hiccup can't take down the worker loop
 * or the HTTP server; `now` is injectable for deterministic tests.
 */
export async function runEmailWorker(now: Date = new Date()): Promise<void> {
  try {
    await processEmailQueue(now);
  } catch (err) {
    logError(err, { job: 'email-worker', step: 'processEmailQueue' });
  }
  try {
    await purgeOldNotifications(now);
  } catch (err) {
    logError(err, { job: 'email-worker', step: 'purgeOldNotifications' });
  }
}
