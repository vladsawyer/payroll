import { docTasks, monthlyEntries } from '@payrollinc/database/schema';
import { and, eq } from 'drizzle-orm';
import { NotFoundError, ValidationError } from '../../lib/errors';
import type { DbHandle } from '../../lib/guards';
import { compoundGuardUpdate } from '../../lib/guards';
import type { Tx } from '../../lib/tx';
import { ensureDocTaskForPaid } from '../doc-tasks/autoCreate';
import { getBlockedReason, isRatesReady } from './guards';
import { lookupTransition } from './transitions';

/**
 * Entry status transition service (payroll-eg8 / F-17). The primary caller of
 * `compoundGuardUpdate` (INV-14) with `statusColumn = monthlyEntries.paymentStatus`.
 *
 * Flow: `lookupTransition(from,to,role)` (422 if absent) → run the row's guard
 * BEFORE the write, in the same txn → `compoundGuardUpdate` (409 on
 * version/status mismatch) → side effects (E5 clear deferred_to_month; E12 reset
 * linked doc_tasks → pending, INV-26, same txn). Defer transitions (E3/E4/E7,
 * `guard='defer'`) are validated by the matrix here but their guarded write
 * lives in F-18 `deferEntry`; calling them through this path is rejected so the
 * TOCTOU-safe FOR UPDATE wrap is never bypassed.
 */

export type ChangeStatusArgs = {
  entryId: string;
  from: string;
  to: string;
  expectedVersion: number;
  role: string;
  userId: string;
};

export type MonthlyEntryRow = typeof monthlyEntries.$inferSelect;

export async function changeEntryStatus(
  handle: DbHandle,
  args: ChangeStatusArgs
): Promise<MonthlyEntryRow> {
  const { entryId, from, to, expectedVersion, role, userId } = args;

  // 1. Matrix lookup (422 on any pair not in §G-19.A; enforces actor INV-15/16).
  const transition = lookupTransition(from, to, role);
  if (transition.guard === 'defer') {
    // Defer's guarded write needs the FOR UPDATE cross-aggregate lock (F-18);
    // never run it through the plain status path.
    throw new ValidationError('Перенос выплаты выполняется через /defer');
  }

  // 2. Load the entry (needed by the guards + the side effects).
  const [entry] = await handle
    .select()
    .from(monthlyEntries)
    .where(eq(monthlyEntries.id, entryId))
    .limit(1);
  if (!entry) {
    throw new NotFoundError();
  }

  // 3. Guard BEFORE the compound-guard (so a guard failure wins over a stale 409).
  if (transition.guard === 'rates') {
    const readiness = await isRatesReady(handle, { id: entry.assignmentId }, entry.month);
    if (!readiness.ready) {
      throw new ValidationError('Не заданы параметры расчёта', { missing: readiness.missing });
    }
  } else if (transition.guard === 'blocked_reason') {
    const reason = await getBlockedReason(handle, entry);
    if (reason !== null) {
      throw new ValidationError(reason);
    }
  }

  // 4. Side-effect set fields applied atomically with the status write.
  const set: Record<string, unknown> = { paymentStatus: to };
  if (transition.sideEffect === 'clear_defer') {
    set.deferredToMonth = null;
  }

  // E12 also resets the linked doc_tasks → pending (INV-26) — needs a txn.
  if (transition.sideEffect === 'reset_doc_tasks') {
    return runReset(handle, entry, { entryId, from, expectedVersion, set, userId });
  }

  // E11 (payment_ready → paid): auto-create the closing-docs task for a paid RUB
  // payout (F-27), atomically with the paid write (same txn).
  if (transition.sideEffect === 'create_doc_task') {
    return runCreateDocTask(handle, entry, { entryId, from, expectedVersion, set, userId });
  }

  const updated = (await compoundGuardUpdate(
    handle,
    monthlyEntries,
    {
      id: entryId,
      expectedFrom: from,
      expectedVersion,
      statusColumn: monthlyEntries.paymentStatus,
      set,
    },
    userId
  )) as MonthlyEntryRow;
  return updated;
}

/** E12: compound-guard the entry AND reset doc_tasks → pending in one txn. */
async function runReset(
  handle: DbHandle,
  entry: MonthlyEntryRow,
  args: {
    entryId: string;
    from: string;
    expectedVersion: number;
    set: Record<string, unknown>;
    userId: string;
  }
): Promise<MonthlyEntryRow> {
  const { entryId, from, expectedVersion, set, userId } = args;
  const run = async (tx: Tx): Promise<MonthlyEntryRow> => {
    const updated = (await compoundGuardUpdate(
      tx as unknown as DbHandle,
      monthlyEntries,
      {
        id: entryId,
        expectedFrom: from,
        expectedVersion,
        statusColumn: monthlyEntries.paymentStatus,
        set,
      },
      userId
    )) as MonthlyEntryRow;
    // Reset the linked doc_tasks for the (month, curator_user_id, dev_id)
    // composite (no FK, INV-26). Other dev/month rows are untouched.
    await tx
      .update(docTasks)
      .set({ status: 'pending', updatedBy: userId, updatedAt: new Date() })
      .where(
        and(
          eq(docTasks.month, entry.month),
          eq(docTasks.curatorUserId, entry.curatorUserId),
          eq(docTasks.devId, entry.devId)
        )
      );
    return updated;
  };
  return (handle as unknown as Tx).transaction(run);
}

/**
 * E11: compound-guard the entry → `paid` AND auto-create the closing-docs task
 * for a paid RUB payout in ONE txn (F-27). The currency check + idempotent
 * upsert live in `ensureDocTaskForPaid`; non-RUB is a no-op there. If either the
 * paid write or the task insert throws, the whole txn rolls back (no
 * paid-without-task, no task-without-paid).
 */
async function runCreateDocTask(
  handle: DbHandle,
  entry: MonthlyEntryRow,
  args: {
    entryId: string;
    from: string;
    expectedVersion: number;
    set: Record<string, unknown>;
    userId: string;
  }
): Promise<MonthlyEntryRow> {
  const { entryId, from, expectedVersion, set, userId } = args;
  const run = async (tx: Tx): Promise<MonthlyEntryRow> => {
    const updated = (await compoundGuardUpdate(
      tx as unknown as DbHandle,
      monthlyEntries,
      {
        id: entryId,
        expectedFrom: from,
        expectedVersion,
        statusColumn: monthlyEntries.paymentStatus,
        set,
      },
      userId
    )) as MonthlyEntryRow;
    await ensureDocTaskForPaid(tx as unknown as DbHandle, entry);
    return updated;
  };
  return (handle as unknown as Tx).transaction(run);
}
