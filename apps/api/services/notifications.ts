import { randomUUID } from 'node:crypto';
import { env } from '@payrollinc/config';
import { notifications } from '@payrollinc/database/schema';
import type { Role } from '@payrollinc/shared';
import { and, eq, inArray, lt, lte, or, sql } from 'drizzle-orm';
import type { db as Db } from '../db';
import { db } from '../db';
import { resend } from '../lib/email';

/**
 * F-37 best-effort email seam (G-16). The `notifications` row is the DURABLE
 * QUEUE; the email is a best-effort side effect. The contract every event site
 * follows: inside the business txn call `createNotification(tx, ...)` (commits
 * atomically with the event), then AFTER commit fire-and-forget
 * `dispatchEmailNow(id).catch(...)`. A send failure NEVER rolls back the
 * business write and NEVER throws out of the request — it is caught, logged,
 * the row marked `failed`, and the worker retries via `processEmailQueue`.
 */

const MAX_ATTEMPTS = 3;
const BACKOFF_BASE_MS = 1000;
const BACKOFF_JITTER = 0.2; // ±20%
const RETENTION_DAYS = 30;

/** Any Drizzle handle that supports insert/update — the shared db or a tx. */
type DbLike = typeof Db;

interface EmailPayload {
  to: string;
  subject: string;
  html: string;
  text: string;
}

interface CreateNotificationInput {
  type: string;
  message: string;
  forRole: Role;
  createdBy: string | null;
  /** When present, the row is enqueued for email (status 'pending'). */
  email?: EmailPayload;
}

/**
 * Insert a notification row via the caller's db/tx handle so it commits
 * atomically with the surrounding business event. With `email`, the row is
 * `pending` and carries the rendered payload (so the worker re-sends without
 * re-deriving); without it, the row is in-app-only (`none`).
 */
export async function createNotification(
  handle: DbLike,
  input: CreateNotificationInput
): Promise<{ id: string }> {
  const id = randomUUID();
  const hasEmail = input.email !== undefined;
  await handle.insert(notifications).values({
    id,
    type: input.type,
    message: input.message,
    forRole: input.forRole,
    createdBy: input.createdBy,
    emailStatus: hasEmail ? 'pending' : 'none',
    emailAttempts: 0,
    emailTo: input.email?.to ?? null,
    emailPayload: input.email
      ? { subject: input.email.subject, html: input.email.html, text: input.email.text }
      : null,
  });
  return { id };
}

/** Pure backoff: base * 4^attempt * (1 ± jitter). Exposed for direct testing. */
export function nextBackoffDelayMs(attempt: number): number {
  const deterministic = BACKOFF_BASE_MS * 4 ** attempt;
  const jitter = 1 + (Math.random() * 2 - 1) * BACKOFF_JITTER;
  return Math.round(deterministic * jitter);
}

/**
 * Best-effort send for a single notification. NEVER throws (best-effort). On
 * success → `sent`; on failure → `failed`, `email_attempts++`, `email_last_error`,
 * and `email_next_attempt_at` scheduled via backoff. A missing RESEND key (the
 * lazy proxy throws) is treated as a loud logged failure, not a crash.
 */
export async function dispatchEmailNow(notificationId: string): Promise<void> {
  const [n] = await db.select().from(notifications).where(eq(notifications.id, notificationId));
  if (!n) return;
  if (!n.emailTo || !n.emailPayload) return; // not an email notification
  if (n.emailStatus === 'none' || n.emailStatus === 'sent') return;

  const payload = n.emailPayload as { subject: string; html: string; text: string };
  const attempt = n.emailAttempts; // attempts BEFORE this try

  try {
    await resend.emails.send({
      from: env.EMAIL_FROM,
      to: n.emailTo,
      subject: payload.subject,
      html: payload.html,
      text: payload.text,
    });
    await db
      .update(notifications)
      .set({ emailStatus: 'sent', emailAttempts: attempt + 1, emailLastError: null })
      .where(eq(notifications.id, notificationId));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // Loud log — a failed/absent email must be visible in the logs (G-16).
    console.error(`[email] dispatch failed for notification ${notificationId}: ${message}`);
    await db
      .update(notifications)
      .set({
        emailStatus: 'failed',
        emailAttempts: attempt + 1,
        emailLastError: message,
        emailNextAttemptAt: new Date(Date.now() + nextBackoffDelayMs(attempt)),
      })
      .where(eq(notifications.id, notificationId));
  }
}

/**
 * Worker tick: dispatch every due `pending`/`failed` row under the attempt cap.
 * Poll predicate: `email_status IN ('pending','failed') AND email_attempts < 3
 * AND (email_next_attempt_at IS NULL OR email_next_attempt_at <= now)`.
 * Returns the number of rows attempted.
 */
export async function processEmailQueue(now: Date): Promise<number> {
  const due = await db
    .select({ id: notifications.id })
    .from(notifications)
    .where(
      and(
        inArray(notifications.emailStatus, ['pending', 'failed']),
        lt(notifications.emailAttempts, MAX_ATTEMPTS),
        or(
          sql`${notifications.emailNextAttemptAt} is null`,
          lte(notifications.emailNextAttemptAt, now)
        )
      )
    );
  for (const { id } of due) {
    await dispatchEmailNow(id);
  }
  return due.length;
}

/**
 * Hard-delete notifications older than the 30-day retention window (INV-38).
 * Returns the number of rows removed. `now` is injectable for testing.
 */
export async function purgeOldNotifications(now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - RETENTION_DAYS * 86400_000);
  const deleted = await db
    .delete(notifications)
    .where(lt(notifications.createdAt, cutoff))
    .returning({ id: notifications.id });
  return deleted.length;
}
