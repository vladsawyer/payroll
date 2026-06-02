import { monthlyEntries, paymentSplits } from '@payrollinc/database/schema';
import { eq } from 'drizzle-orm';
import { NotFoundError, ValidationError } from '../../lib/errors';
import type { DbHandle } from '../../lib/guards';
import { compoundGuardUpdate } from '../../lib/guards';
import { type Db, hasReadyOrPaidSplit, withMonthDevLock } from '../../lib/tx';
import { lookupTransition } from './transitions';

/**
 * Deferred payments (payroll-3xp / F-18). `deferEntry` implements E3/E4
 * (curator) and E7 (FD): the defer-guard (G-d/INV-19) re-check + the compound
 * UPDATE run INSIDE `withMonthDevLock` (FOR UPDATE on (month,dev_id)) so the
 * TOCTOU window against a concurrent split-create is closed (INV-33). The record
 * STAYS in its source month — only `deferred_to_month` is set.
 *
 * `undeferEntry` implements E5 ("снять отсрочку"): a plain compound-guard UPDATE
 * back to `not_ready` clearing `deferred_to_month` (no split lock — un-defer
 * never conflicts; the entry was deferred precisely because no ready split existed).
 */

export type MonthlyEntryRow = typeof monthlyEntries.$inferSelect;

export const deferBlockedMessage = 'Нельзя отложить выплату при существующих готовых сплитах';

export async function deferEntry(
  db: DbHandle,
  args: {
    entryId: string;
    deferredToMonth: string;
    expectedVersion: number;
    role: string;
    userId: string;
  }
): Promise<MonthlyEntryRow> {
  const { entryId, deferredToMonth, expectedVersion, role, userId } = args;

  const [entry] = await db
    .select()
    .from(monthlyEntries)
    .where(eq(monthlyEntries.id, entryId))
    .limit(1);
  if (!entry) {
    throw new NotFoundError();
  }

  // Validate the transition via the SHARED matrix (E3/E4 curator, E7 FD).
  // Any other source state → 422 invalid transition.
  lookupTransition(entry.paymentStatus, 'deferred', role);

  return withMonthDevLock(
    db as unknown as Db,
    {
      month: entry.month,
      devId: entry.devId,
      tables: { monthlyEntries, paymentSplits },
    },
    async (tx) => {
      // Defer-guard G-d re-checked INSIDE the lock (TOCTOU close, INV-33).
      if (await hasReadyOrPaidSplit(tx, entry.month, entry.devId, paymentSplits)) {
        throw new ValidationError(deferBlockedMessage);
      }
      const updated = (await compoundGuardUpdate(
        tx as unknown as DbHandle,
        monthlyEntries,
        {
          id: entryId,
          expectedFrom: entry.paymentStatus,
          expectedVersion,
          statusColumn: monthlyEntries.paymentStatus,
          set: { paymentStatus: 'deferred', deferredToMonth },
        },
        userId
      )) as MonthlyEntryRow;
      return updated;
    }
  );
}

/**
 * E5 un-defer: compound-guard `deferred → not_ready`, clearing
 * `deferred_to_month`. No split lock needed.
 */
export async function undeferEntry(
  db: DbHandle,
  args: { entryId: string; expectedVersion: number; userId: string }
): Promise<MonthlyEntryRow> {
  const { entryId, expectedVersion, userId } = args;
  const updated = (await compoundGuardUpdate(
    db,
    monthlyEntries,
    {
      id: entryId,
      expectedFrom: 'deferred',
      expectedVersion,
      statusColumn: monthlyEntries.paymentStatus,
      set: { paymentStatus: 'not_ready', deferredToMonth: null },
    },
    userId
  )) as MonthlyEntryRow;
  return updated;
}
