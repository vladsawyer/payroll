import { randomUUID } from 'node:crypto';
import { assignments, docTasks } from '@payrollinc/database/schema';
import { eq } from 'drizzle-orm';
import type { DbHandle } from '../../lib/guards';

/**
 * payroll-icw (F-27) — auto-create a `doc_tasks` row when a payout hits `paid`
 * AND the assignment's `payout_currency = 'RUB'`.
 *
 * Wired into eg8's E11 (`payment_ready → paid`) success path inside the SAME
 * transaction so paid + doc_task creation are atomic. Idempotent against the
 * UNIQUE (month, curator_user_id, dev_id) triple (INV-4) via ON CONFLICT DO
 * NOTHING — re-paying the same entry never duplicates, and a second assignment
 * for the same (curator, dev, month) reuses the one task.
 *
 * Reads `dev_id` from the denormalized `monthly_entries.dev_id` (G-10), and
 * `payout_currency` by JOIN on `assignments` (the currency lives on the
 * assignment, NOT the entry). Non-RUB → no-op. Never touches the edo fields.
 */

/** The minimal just-paid entry shape this side-effect reads. */
export type PaidEntry = {
  month: string;
  curatorUserId: string;
  devId: string;
  assignmentId: string;
};

export async function ensureDocTaskForPaid(handle: DbHandle, entry: PaidEntry): Promise<void> {
  // Currency lives on the assignment (data-model line 132), resolved by JOIN on
  // the entry's assignment_id — never read off the entry.
  const [a] = await handle
    .select({ payoutCurrency: assignments.payoutCurrency })
    .from(assignments)
    .where(eq(assignments.id, entry.assignmentId))
    .limit(1);

  if (!a || a.payoutCurrency !== 'RUB') {
    return; // non-RUB (or unknown assignment) → no closing-docs task.
  }

  await handle
    .insert(docTasks)
    .values({
      id: randomUUID(),
      month: entry.month,
      curatorUserId: entry.curatorUserId,
      devId: entry.devId,
      status: 'pending',
      docReady: 'not_ready',
      updatedBy: entry.curatorUserId,
    })
    // INV-4: UNIQUE (month, curator_user_id, dev_id). Idempotent — a second pay
    // for the same triple is a no-op, never a duplicate.
    .onConflictDoNothing({
      target: [docTasks.month, docTasks.curatorUserId, docTasks.devId],
    });
}
