import { and, eq, inArray } from 'drizzle-orm';
import type { BunSQLDatabase } from 'drizzle-orm/bun-sql';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';

/**
 * Cross-aggregate SELECT...FOR UPDATE transaction wrapper (INV-33).
 *
 * `withMonthDevLock` opens ONE transaction, pessimistically locks the
 * `(month, dev_id)` rows across BOTH aggregates in a deterministic order
 * (monthly_entries BEFORE payment_splits — every caller, so concurrent
 * defer-vs-split txns queue instead of deadlocking), then runs the caller's
 * `work` callback with the locked snapshot. The callback re-checks its
 * precondition under the lock and calls payroll-3m4's `compoundGuardUpdate(tx,
 * …)` with the SAME `tx` (pessimistic lock + optimistic version). Throwing
 * inside the callback auto-ROLLBACKs (bun-sql → real BEGIN/COMMIT/ROLLBACK), so
 * "on any error the whole transaction rolls back" needs no manual rollback.
 *
 * Extension point (NOT built here): sync (INV-32) wants a month-wide / multi-dev
 * lock — generalise `devId` to an array later. This story handles the single
 * `(month, dev_id)` pair only.
 */

/** A lockable aggregate table — must carry `id`, `month`, `devId` for the predicate. */
type LockableTable = PgTable & { id: PgColumn; month: PgColumn; devId: PgColumn };

/** A table with a `status` column, for the lock-aware split predicates. */
type StatusTable = LockableTable & { status: PgColumn };

/** The pooled `db` handle (`drizzle-orm/bun-sql`). */
export type Db = BunSQLDatabase<Record<string, never>>;

/**
 * The transaction handle Drizzle hands to `db.transaction`'s callback. Derived
 * from the real type so it always matches the query-builder API (`.select`,
 * `.update`, `.execute`, `.for`) — and is assignable to payroll-3m4's
 * `compoundGuardUpdate(tx, …)` first argument.
 */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** The rows locked for the `(month, dev_id)` key, passed to `work`. */
export type LockedRows = {
  entries: Array<Record<string, unknown>>;
  splits: Array<Record<string, unknown>>;
};

export type MonthDevLockOptions = {
  month: string;
  devId: string;
  /**
   * The two aggregate tables to lock. Production passes the schema's
   * `monthlyEntries` / `paymentSplits`; tests pass minimal mirrors.
   */
  tables: { monthlyEntries: LockableTable; paymentSplits: LockableTable };
};

/**
 * Run `work` inside a transaction with both `(month, dev_id)` aggregates locked
 * FOR UPDATE (entries then splits). Returns `work`'s resolved value.
 */
export async function withMonthDevLock<T>(
  db: Db,
  opts: MonthDevLockOptions,
  work: (tx: Tx, locked: LockedRows) => Promise<T>
): Promise<T> {
  const { month, devId, tables } = opts;
  return db.transaction(async (tx) => {
    // Deterministic lock order: monthly_entries BEFORE payment_splits.
    const entries = await tx
      .select()
      .from(tables.monthlyEntries)
      .where(and(eq(tables.monthlyEntries.month, month), eq(tables.monthlyEntries.devId, devId)))
      .for('update');
    const splits = await tx
      .select()
      .from(tables.paymentSplits)
      .where(and(eq(tables.paymentSplits.month, month), eq(tables.paymentSplits.devId, devId)))
      .for('update');
    return work(tx, { entries, splits });
  });
}

/** Split statuses that block a defer (G-d / INV-18/19). */
const READY_OR_PAID = ['payment_ready', 'paid'] as const;

/**
 * G-d / INV-18/19: does a `payment_ready` or `paid` split exist for the
 * `(month, dev_id)` key? Runs against the already-locked snapshot.
 */
export async function hasReadyOrPaidSplit(
  tx: Tx,
  month: string,
  devId: string,
  paymentSplits: StatusTable
): Promise<boolean> {
  const rows = await tx
    .select({ id: paymentSplits.id })
    .from(paymentSplits)
    .where(
      and(
        eq(paymentSplits.month, month),
        eq(paymentSplits.devId, devId),
        inArray(paymentSplits.status, [...READY_OR_PAID])
      )
    );
  return rows.length > 0;
}

/** G-e: does ANY split exist for the `(month, dev_id)` key? Locked snapshot. */
export async function anySplitExists(
  tx: Tx,
  month: string,
  devId: string,
  paymentSplits: LockableTable
): Promise<boolean> {
  const rows = await tx
    .select({ id: paymentSplits.id })
    .from(paymentSplits)
    .where(and(eq(paymentSplits.month, month), eq(paymentSplits.devId, devId)));
  return rows.length > 0;
}
