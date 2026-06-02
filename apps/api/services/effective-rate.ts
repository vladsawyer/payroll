import { assignmentRateHistory, projectTeamRateHistory } from '@payrollinc/database/schema';
import { and, desc, eq, isNull, lte, or, sql } from 'drizzle-orm';
import { db } from '../db';
import type { DbHandle } from '../lib/guards';

/**
 * Two DISTINCT effective-rate resolvers (INV-29 / FACT-020 / CONFLICT-001).
 *
 * CONFLICT-001 was resolved by keeping BOTH resolvers — never unifying them:
 *   - `getEffectiveAssignmentRate` anchors on the month START (YYYY-MM-01,
 *     INV-27) and reads `assignment_rate_history` (a max-`effective_from` lookup).
 *   - `getEffectiveMemberRate`     anchors on the month MID  (YYYY-MM-15,
 *     INV-28) and reads `project_team_rate_history` (an interval-CONTAINS lookup).
 *
 * The two pivot days (1st vs 15th), the two tables, and the two query shapes are
 * intentionally different. Do NOT collapse them into a single parameterized
 * "generic resolver": the divergence is a product requirement, proven by the
 * headline divergent-history test (services/__tests__/effective-assignment-rate.test.ts).
 * A future "DRY" merge is a regression — keep the two names and two anchors.
 *
 * Both accept an optional `tx | db` handle so they compose inside a sync/payment
 * transaction and read the same locked snapshot.
 */

export type RateHistoryRow = typeof projectTeamRateHistory.$inferSelect;
export type AssignmentRateHistoryRow = typeof assignmentRateHistory.$inferSelect;

/** A `YYYY-MM` month key, or a `Date` normalized (in UTC) to its month. */
export type MonthInput = string | Date;

/** Normalize a `MonthInput` to its `YYYY-MM` key (UTC; day/time discarded). */
function monthKey(month: MonthInput): string {
  return typeof month === 'string' ? month : month.toISOString().slice(0, 7);
}

/**
 * 'YYYY-MM' (or a Date's month) → the month-START calendar date 'YYYY-MM-01'.
 * The ASSIGNMENT anchor (INV-27). Distinct from `monthMid` (the member anchor).
 */
export function monthStart(month: MonthInput): string {
  return `${monthKey(month)}-01`;
}

/**
 * 'YYYY-MM' (or a Date's month) → the month-MID calendar date 'YYYY-MM-15'.
 * The MEMBER anchor (INV-28). Distinct from `monthStart` (the assignment anchor).
 */
export function monthMid(month: MonthInput): string {
  return `${monthKey(month)}-15`;
}

/**
 * Effective ASSIGNMENT rate resolver (INV-27 / INV-29).
 *
 * Resolves the `assignment_rate_history` row with the MAXIMUM `effective_from`
 * that is on or before the month START (YYYY-MM-01):
 *   WHERE assignment_id = ? AND effective_from <= month_start
 *   ORDER BY effective_from DESC LIMIT 1
 * (the 1st is inclusive). Uses `idx_arh_assignment_effective
 * (assignment_id, effective_from DESC)`. Returns the row, or undefined when no
 * history precedes the month (a correctly-seeded assignment always has a row
 * from month one — see payroll-tx7's create/auto-create seed). Accepts an
 * optional `tx | db` handle for transactional composition.
 *
 * INV-29: this is DISTINCT from `getEffectiveMemberRate` (YYYY-MM-15) — different
 * name, different table, different pivot day (1st vs 15th). Do NOT merge them.
 */
export async function getEffectiveAssignmentRate(
  assignmentId: string,
  month: MonthInput,
  handle: DbHandle = db
): Promise<AssignmentRateHistoryRow | undefined> {
  const start = monthStart(month);
  const [row] = await handle
    .select()
    .from(assignmentRateHistory)
    .where(
      and(
        eq(assignmentRateHistory.assignmentId, assignmentId),
        lte(assignmentRateHistory.effectiveFrom, start)
      )
    )
    .orderBy(desc(assignmentRateHistory.effectiveFrom))
    .limit(1);
  return row as AssignmentRateHistoryRow | undefined;
}

/**
 * Effective project-team-MEMBER rate resolver (INV-28 / INV-29).
 *
 * Resolves the `project_team_rate_history` interval CONTAINING the month-MID
 * point (YYYY-MM-15): the row where
 *   effective_from <= month_mid AND (effective_to IS NULL OR effective_to >= month_mid)
 * (both bounds inclusive; `effective_to IS NULL` = open/current interval).
 * Intervals never overlap (the rate-change tx closes the previous interval at
 * `new.effective_from - 1 day`), so at most one row matches; the defensive
 * `ORDER BY effective_from DESC LIMIT 1` picks the latest should they ever
 * overlap. Returns the row, or undefined if none. Accepts an optional `tx | db`
 * handle so it composes inside a transaction (the rate-change tx re-reads under
 * the lock).
 *
 * INV-29: this is DISTINCT from `getEffectiveAssignmentRate` (YYYY-MM-01) —
 * different name, different table, different pivot day (15th vs 1st). Do NOT
 * merge them.
 */
export async function getEffectiveMemberRate(
  memberId: string,
  month: MonthInput,
  handle: DbHandle = db
): Promise<RateHistoryRow | undefined> {
  const mid = monthMid(month);
  const [row] = await handle
    .select()
    .from(projectTeamRateHistory)
    .where(
      and(
        eq(projectTeamRateHistory.memberId, memberId),
        lte(projectTeamRateHistory.effectiveFrom, mid),
        or(
          isNull(projectTeamRateHistory.effectiveTo),
          sql`${projectTeamRateHistory.effectiveTo} >= ${mid}`
        )
      )
    )
    .orderBy(desc(projectTeamRateHistory.effectiveFrom))
    .limit(1);
  return row as RateHistoryRow | undefined;
}
