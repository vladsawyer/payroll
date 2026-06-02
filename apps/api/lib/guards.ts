import { and, eq, sql } from 'drizzle-orm';
import type { PgColumn, PgDatabase, PgQueryResultHKT, PgTable } from 'drizzle-orm/pg-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { touchUpdated } from './audit';
import { ConflictError, NotFoundError, PreconditionRequiredError } from './errors';

/**
 * Compound-guard + optimistic-version helpers (INV-14, G-19).
 *
 * The compound-guard runs the status transition as ONE statement:
 *   UPDATE <table> SET <statusCol>=<new>, version=version+1, updated_at=now,
 *     updated_by=user, <...extra set>
 *   WHERE id=$id AND <statusCol>=$expectedFrom AND version=$expectedVersion
 *   RETURNING *
 * — so the WHERE predicate is the concurrency seam (no read-then-write race).
 * 0 rows ⇒ re-read inside the SAME handle ⇒ ConflictError(current_state) (row
 * exists) or NotFoundError (row gone). The first param is a `tx | db` handle so
 * the guard composes inside payroll-x0n's `withMonthDevLock` (the re-read must
 * use the same transaction for a consistent snapshot).
 *
 * NOTE: this file is also the natural home for the read-only predicate guards
 * (G-a..G-e) added by later epics; only the compound-guard + If-Match live here.
 */

/**
 * A Drizzle handle exposing the query builders the guard needs. Both the pooled
 * `db` (`BunSQLDatabase`) and a transaction (`PgTransaction`) extend
 * `PgDatabase`, so the guard runs standalone OR inside an open transaction
 * (payroll-x0n's `withMonthDevLock` passes its `tx` here). Typed as the shared
 * `PgDatabase` base — not driver internals.
 */
// biome-ignore lint/suspicious/noExplicitAny: PgDatabase's schema generic is invariant; `any` here is the standard Drizzle idiom for a driver-agnostic handle that accepts both the pooled db and a transaction.
export type DbHandle = PgDatabase<PgQueryResultHKT, any, any>;

/** A guarded table must carry `id`, `version`, `updatedAt`, `updatedBy`. */
type GuardedTable = PgTable & {
  id: PgColumn;
  version: PgColumn;
  updatedAt: PgColumn;
  updatedBy: PgColumn;
};

export type CompoundGuardArgs = {
  /** Primary key of the row to transition. */
  id: string;
  /** Required current value of the status column (precondition). */
  expectedFrom: string;
  /** Required current `version` (optimistic concurrency precondition). */
  expectedVersion: number;
  /** The status column to guard on (e.g. `monthlyEntries.paymentStatus`, `paymentSplits.status`). */
  statusColumn: PgColumn;
  /**
   * Extra `.set({...})` fragment, including the new status value. The new status
   * is written via this set (e.g. `{ status: 'submitted' }` or `{ paymentStatus: 'paid' }`).
   */
  set: Record<string, unknown>;
};

/**
 * INV-14 compound-guard. Returns the updated row on success (version
 * incremented by exactly 1). On precondition failure: ConflictError with the
 * freshly re-read row; if the row is gone: NotFoundError. Accepts a `tx | db`
 * handle so it composes inside an outer transaction.
 */
export async function compoundGuardUpdate(
  handle: DbHandle,
  table: GuardedTable,
  args: CompoundGuardArgs,
  userId: string
): Promise<Record<string, unknown>> {
  const { id, expectedFrom, expectedVersion, statusColumn, set } = args;

  const updated = await handle
    .update(table)
    .set({
      ...set,
      version: sql`${table.version} + 1`,
      ...touchUpdated(userId),
    })
    .where(
      and(eq(table.id, id), eq(statusColumn, expectedFrom), eq(table.version, expectedVersion))
    )
    .returning();

  if (updated.length === 1) {
    return updated[0];
  }

  // 0 rows: re-read within the SAME handle (consistent snapshot inside a tx).
  const current = await handle.select().from(table).where(eq(table.id, id)).limit(1);
  if (current.length === 0) {
    throw new NotFoundError();
  }
  throw new ConflictError(current[0]);
}

/**
 * Zod body fallback for routes carrying the expected version in the JSON body
 * instead of the canonical `If-Match` header. Coerces strings, rejects negative.
 */
export const expectedVersionSchema = z.coerce.number().int().nonnegative();

/**
 * Parse the canonical `If-Match` version header on a PATCH (optimistic
 * concurrency). Strips a weak validator (`W/"3"`) and surrounding quotes
 * (`"3"` → `3`), validates a non-negative integer, returns the number. Missing
 * or malformed ⇒ PreconditionRequiredError (428).
 */
export function parseIfMatch(c: Context): number {
  const raw = c.req.header('If-Match');
  if (raw === undefined) {
    throw new PreconditionRequiredError();
  }
  // Strip weak validator marker then surrounding double quotes.
  const stripped = raw
    .trim()
    .replace(/^W\//i, '')
    .replace(/^"(.*)"$/, '$1')
    .trim();
  if (!/^\d+$/.test(stripped)) {
    throw new PreconditionRequiredError('If-Match must be a non-negative integer version');
  }
  return Number(stripped);
}
