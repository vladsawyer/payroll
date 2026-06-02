import { developers, docTasks, user } from '@payrollinc/database/schema';
import { and, eq, isNull, or } from 'drizzle-orm';
import type { db } from '../../db';
import { ConflictError, NotFoundError, ValidationError } from '../../lib/errors';
import { compoundGuardUpdate, type DbHandle } from '../../lib/guards';
import type { Tx } from '../../lib/tx';
import { buildNotificationFor, createNotification, dispatchEmailNow } from '../notifications';
import type { DocTaskRow } from './curatorUpdate';

/**
 * payroll-58y (F-28) — declarative EDO signature (DEC-014, no real provider).
 *
 * Precondition (G-03/UR-28): `status === 'done'` — else 422. Idempotency: a row
 * already `edo_signed` is a 409 (the compound-guard on `expectedFrom
 * status='done'` + version yields 0 rows when re-signed).
 *
 * On success, IN THE SAME txn, insert an `edo_signed` / `for_role='fd'`
 * notification (INV-44/45) — the durable email queue (G-16). The F-37 worker
 * (payroll-52k) turns it into a Resend email to FD; this service NEVER sends
 * inline and NEVER rolls back the sign on email failure (best-effort async).
 *
 * `edo_signed_at` is a `date` column → store today's UTC date (no time).
 */

const STATUS_NOT_DONE = 'Нельзя подписать ЭДО до формирования документов (status != done)';

/** Today's date as 'YYYY-MM-DD' (UTC) for the `date` column. */
function todayDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export type SignEdoArgs = {
  docTaskId: string;
  expectedVersion: number;
  userId: string;
};

export async function signEdo(handle: DbHandle, args: SignEdoArgs): Promise<DocTaskRow> {
  const { docTaskId, expectedVersion, userId } = args;

  const [row] = (await handle
    .select()
    .from(docTasks)
    .where(eq(docTasks.id, docTaskId))
    .limit(1)) as [DocTaskRow?];
  if (!row) {
    throw new NotFoundError();
  }

  // Precondition (G-03): documents must be formed first. Checked before the
  // guard so a 422 wins over a stale 409.
  if (row.status !== 'done') {
    throw new ValidationError(STATUS_NOT_DONE);
  }
  // Idempotency: an already-signed row is a conflict (no duplicate notification).
  if (row.edoSigned) {
    throw new ConflictError(row);
  }

  // Resolve the developer name for the message (best-effort, outside the txn).
  const devName = await resolveDevName(handle, row.devId);

  const run = async (tx: Tx): Promise<{ updated: DocTaskRow; notificationId: string | null }> => {
    const updated = (await compoundGuardUpdate(
      tx as unknown as DbHandle,
      docTasks,
      {
        id: docTaskId,
        expectedFrom: 'done',
        expectedVersion,
        statusColumn: docTasks.status,
        set: { edoSigned: true, edoSignedAt: todayDate() },
      },
      userId
    )) as DocTaskRow;

    // INV-44/45: FD notification in the SAME txn (durable email queue, G-16).
    const built = buildNotificationFor({ event: 'edo_signed', payload: { devName } });
    const recipients = await fdRecipientEmails(tx as unknown as DbHandle);
    const email =
      built.email && recipients.length > 0
        ? {
            to: recipients.join(','),
            subject: built.email.subject,
            html: built.message,
            text: built.message,
          }
        : undefined;
    const { id } = await createNotification(tx as unknown as typeof db, {
      type: built.type,
      message: built.message,
      forRole: built.forRole,
      createdBy: userId,
      email,
    });
    return { updated, notificationId: email ? id : null };
  };

  const { updated, notificationId } = await (handle as unknown as Tx).transaction(run);

  // Best-effort, post-commit: a send failure NEVER rolls back the sign (G-16).
  // The worker (processEmailQueue) retries `pending`/`failed` rows.
  if (notificationId) {
    void dispatchEmailNow(notificationId).catch((err) =>
      console.error('[edo_signed] email dispatch error:', err)
    );
  }

  return updated;
}

/** Developer display name for the notification message (best-effort). */
async function resolveDevName(handle: DbHandle, devId: string): Promise<string | undefined> {
  const [d] = await handle
    .select({ name: developers.name })
    .from(developers)
    .where(eq(developers.id, devId))
    .limit(1);
  return d?.name;
}

/**
 * Non-banned FD recipient emails (INV-44) for the email queue. `banned` is a
 * NULLABLE boolean, so "not banned" is `banned IS NULL OR banned = false` (a
 * plain `= false` would wrongly drop the normal NULL-banned users).
 */
async function fdRecipientEmails(handle: DbHandle): Promise<string[]> {
  const rows = await handle
    .select({ email: user.email })
    .from(user)
    .where(and(eq(user.role, 'fd'), or(isNull(user.banned), eq(user.banned, false))));
  return rows.map((r) => r.email).filter((e): e is string => Boolean(e));
}
