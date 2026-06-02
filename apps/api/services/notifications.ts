import { randomUUID } from 'node:crypto';
import { env } from '@payrollinc/config';
import { notifications } from '@payrollinc/database/schema';
import type { Role } from '@payrollinc/shared';
import { and, count, desc, eq, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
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

/* ============================================================================
 * Read / mark — the APPEND-ONLY feed surface (F-32 / payroll-qfe).
 *
 * The feed is role-scoped (G-06: `for_role` is ALWAYS the session user's single
 * role, never a client param) and append-only — there is intentionally NO
 * `updateNotification` (type/message are immutable) and NO `deleteNotification`
 * (the 30-day `purgeOldNotifications` is the only deletion). `markRead` is the
 * sole mutation, and it only ever flips `read_at`.
 * ==========================================================================*/

/** The slim feed row the bell consumes (no email-queue columns). */
export interface NotificationRow {
  id: string;
  type: string;
  message: string;
  forRole: Role;
  readAt: Date | null;
  createdAt: Date;
}

const DEFAULT_FEED_LIMIT = 50;

const FEED_COLUMNS = {
  id: notifications.id,
  type: notifications.type,
  message: notifications.message,
  forRole: notifications.forRole,
  readAt: notifications.readAt,
  createdAt: notifications.createdAt,
} as const;

/**
 * The role-filtered, newest-first feed (INV-44). `for_role = $role` is the only
 * filter — a row for another role is NEVER returned. `limit` caps the list
 * (~50); the authoritative unread total comes from `countUnreadForRole`, not a
 * recount of this (capped) list.
 */
export async function listForRole(
  role: Role,
  opts: { limit?: number } = {}
): Promise<NotificationRow[]> {
  const limit = opts.limit ?? DEFAULT_FEED_LIMIT;
  return db
    .select(FEED_COLUMNS)
    .from(notifications)
    .where(eq(notifications.forRole, role))
    .orderBy(desc(notifications.createdAt))
    .limit(limit);
}

/**
 * Unread count for a role — `COUNT(*) WHERE for_role=$role AND read_at IS NULL`
 * (uses `idx_notif_role_unread`). The bell badge binds to this authoritative
 * number, independent of the capped list.
 */
export async function countUnreadForRole(role: Role): Promise<number> {
  const [r] = await db
    .select({ n: count() })
    .from(notifications)
    .where(and(eq(notifications.forRole, role), isNull(notifications.readAt)));
  return r?.n ?? 0;
}

/**
 * Mark a notification read (idempotent, role-scoped). The
 * `for_role=$role AND read_at IS NULL` guard means:
 *   - wrong role        → 0 rows updated → returns null (route maps to 404),
 *   - already read      → 0 rows updated → returns null,
 *   - own unread row    → `read_at = NOW()`, returns the updated row.
 * A user can therefore never mark another role's row (G-06 / INV-44). The
 * second call on an already-read row is a no-op, so the route should re-read to
 * keep PATCH idempotent (200) rather than 404-ing a re-click — handled at the
 * route. This function reports only "did I just flip a row".
 */
export async function markRead(id: string, role: Role): Promise<NotificationRow | null> {
  const [updated] = await db
    .update(notifications)
    .set({ readAt: sql`now()` })
    .where(
      and(eq(notifications.id, id), eq(notifications.forRole, role), isNull(notifications.readAt))
    )
    .returning(FEED_COLUMNS);
  return updated ?? null;
}

/** Read one own-role row (any read-state) — lets the route keep PATCH idempotent. */
export async function getForRole(id: string, role: Role): Promise<NotificationRow | null> {
  const [r] = await db
    .select(FEED_COLUMNS)
    .from(notifications)
    .where(and(eq(notifications.id, id), eq(notifications.forRole, role)));
  return r ?? null;
}

/* ============================================================================
 * Autocreate-trigger contract — the SINGLE SOURCE OF TRUTH for the 5 events
 * (F-32 / INV-45). This story does NOT fire the events; the owning stories
 * (edo payroll-58y, reimbursement/payment payroll-ubx, invite payroll-362,
 * password-reset payroll-wt7) import `buildNotificationFor` so `type`,
 * `for_role`, the Russian `message`, and the email flag are derived in ONE
 * place. `payment_paid` is in-app ONLY (no `email`) per INV-45 → createNotification
 * stores it with `email_status='none'`.
 * ==========================================================================*/

export type NotificationEvent =
  | { event: 'edo_signed'; payload?: { devName?: string } }
  | { event: 'reimbursement_returned'; payload?: { comment?: string } }
  | { event: 'payment_paid'; payload?: { devName?: string } }
  | { event: 'invite'; payload: { role: Role; email?: string } }
  | { event: 'password_reset'; payload: { role: Role } };

export type NotificationEventName = NotificationEvent['event'];

/** What a trigger yields: the canonical createNotification inputs (sans email payload body). */
export interface BuiltNotification {
  type: NotificationEventName;
  forRole: Role;
  message: string;
  /** Present ⇒ the event also enqueues a worker email (G-16). Absent ⇒ in-app only. */
  email?: { subject: string };
}

/**
 * Map a trigger event to its canonical `{ type, forRole, message, email? }`.
 * The caller composes the full `EmailPayload` (to/html/text) from `email.subject`
 * + its own recipient when `email` is present, then calls `createNotification`.
 */
export function buildNotificationFor(input: NotificationEvent): BuiltNotification {
  switch (input.event) {
    case 'edo_signed':
      return {
        type: 'edo_signed',
        forRole: 'fd',
        message: input.payload?.devName
          ? `Документ ЭДО подписан: ${input.payload.devName}`
          : 'Документ подписан в ЭДО',
        email: { subject: 'Документ подписан в ЭДО' },
      };
    case 'reimbursement_returned':
      return {
        type: 'reimbursement_returned',
        forRole: 'curator',
        message: input.payload?.comment
          ? `Возмещение возвращено на доработку: ${input.payload.comment}`
          : 'Возмещение возвращено на доработку',
        email: { subject: 'Возмещение возвращено на доработку' },
      };
    case 'payment_paid':
      // INV-45: in-app ONLY — no `email` (createNotification ⇒ email_status='none').
      return {
        type: 'payment_paid',
        forRole: 'curator',
        message: input.payload?.devName
          ? `Выплата проведена: ${input.payload.devName}`
          : 'Выплата проведена',
      };
    case 'invite':
      return {
        type: 'invite',
        forRole: input.payload.role,
        message: 'Вас пригласили в систему. Завершите регистрацию по ссылке из письма.',
        email: { subject: 'Приглашение в систему' },
      };
    case 'password_reset':
      return {
        type: 'password_reset',
        forRole: input.payload.role,
        message: 'Запрошен сброс пароля. Ссылка отправлена на вашу почту.',
        email: { subject: 'Сброс пароля' },
      };
  }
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
