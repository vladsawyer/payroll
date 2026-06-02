import { isNull, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';

/**
 * Audit-column setters & soft-delete surfacing (G-11, INV-37, INV-43).
 *
 * The schema declares four audit tiers:
 *   - Tier 1 (masters): created/updated audit + `deleted_at` (soft delete).
 *   - Tier 2 (operational rows): created/updated audit, NO soft delete.
 *   - Tier 3 (history / append-only) and Tier 4 (seed): IMMUTABLE (INV-43) —
 *     they get NO audit setters at all.
 *
 * Tier 3/4: no audit setters — immutable.
 * (Intentionally there is no `touchHistory`/`updateSeed` export; callers must
 * never reach for an update helper against append-only/seed tables.)
 *
 * Helpers return plain objects suitable for Drizzle `.set()` / `.values()`.
 * All timestamps are `new Date()` (timestamptz UTC), matching the Better-Auth
 * idiom in schema.ts (`$defaultFn(() => new Date())`).
 */

/** `.values()` fragment for an insert (Tier 1/2). */
export type CreateStamp = {
  createdAt: Date;
  updatedAt: Date;
  updatedBy: string;
  createdBy?: string;
};

/** `.set()` fragment for an update (Tier 1/2). Spread by compound-guard (payroll-3m4). */
export type UpdateStamp = {
  updatedAt: Date;
  updatedBy: string;
};

/** `.set()` fragment for a soft delete (Tier 1 masters only, INV-37). */
export type SoftDeleteStamp = {
  deletedAt: Date;
};

/**
 * Insert-time audit stamp (Tier 1/2). By default stamps created/updated
 * timestamps and `updated_by`. Pass `{ withCreatedBy: true }` for tables that
 * also declare `created_by` (e.g. reimbursements / history feeds).
 */
export function stampCreate(userId: string, opts?: { withCreatedBy?: boolean }): CreateStamp {
  const now = new Date();
  const stamp: CreateStamp = {
    createdAt: now,
    updatedAt: now,
    updatedBy: userId,
  };
  if (opts?.withCreatedBy) {
    stamp.createdBy = userId;
  }
  return stamp;
}

/**
 * Update-time audit stamp (Tier 1/2). This is the exact shape payroll-3m4's
 * compound-guard spreads into its `.set({...})`, so the shape is load-bearing.
 */
export function touchUpdated(userId: string): UpdateStamp {
  return { updatedAt: new Date(), updatedBy: userId };
}

/** Soft-delete stamp (Tier 1 masters only, INV-37). */
export function softDelete(): SoftDeleteStamp {
  return { deletedAt: new Date() };
}

/** Cyrillic suffix surfaced on soft-deleted masters in history/picker contexts. */
const DISABLED_SUFFIX = ' [Отключён]';

/**
 * Active-row predicate (INV-37 `WHERE deleted_at IS NULL`). Compose into
 * `and(...)` on every NEW-OP picker so soft-deleted masters are not selectable.
 * Generic over any Tier-1 table carrying `deleted_at`.
 */
export function activeOnly(table: PgTable & { deletedAt: PgColumn }): SQL {
  return isNull(table.deletedAt);
}

/**
 * Surface a soft-deleted master in HISTORY/event feeds: append `[Отключён]`
 * when the row is deleted, otherwise return the label unchanged. (New-op
 * pickers should instead filter with `activeOnly`; history views deliberately
 * include deleted rows but tag them.)
 */
export function withDisabledSuffix(label: string, deletedAt: Date | null | undefined): string {
  return deletedAt ? `${label}${DISABLED_SUFFIX}` : label;
}

/**
 * History-list label helper: read `labelField` off a row and apply the
 * `[Отключён]` suffix when the row is soft-deleted.
 */
export function labelForHistory<R extends { deletedAt: Date | null | undefined }>(
  row: R,
  labelField: keyof R
): string {
  return withDisabledSuffix(String(row[labelField]), row.deletedAt);
}
