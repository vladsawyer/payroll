import { projectTeamRateHistory } from '@payrollinc/database/schema';
import { and, eq, isNull, lte, or, sql } from 'drizzle-orm';
import { db } from '../db';
import type { DbHandle } from '../lib/guards';

/**
 * Effective project-team-MEMBER rate resolver (INV-28 / INV-29 / payroll-dfn).
 *
 * Resolves the `project_team_rate_history` interval covering the MONTH-MID point
 * (YYYY-MM-15): the row where
 *   effective_from <= month_mid AND (effective_to IS NULL OR effective_to >= month_mid)
 * (both bounds inclusive). Intervals never overlap (the rate-change tx closes the
 * previous interval at `new.effective_from - 1 day`), so at most one row matches.
 *
 * INV-29: this is DISTINCT from the assignment resolver
 * (`get_effective_assignment_rate`, YYYY-MM-01). The two must NOT be merged —
 * different name, different file, different pivot day (15th vs 1st).
 */

export type RateHistoryRow = typeof projectTeamRateHistory.$inferSelect;

/** 'YYYY-MM' → the month-mid calendar date 'YYYY-MM-15'. */
export function monthMid(month: string): string {
  return `${month}-15`;
}

/**
 * The single rate-history interval covering YYYY-MM-15 for a member, or
 * undefined if none. Accepts an optional `tx | db` handle so it composes inside
 * a transaction (the rate-change tx re-reads under the lock).
 */
export async function getEffectiveMemberRate(
  memberId: string,
  month: string,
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
    .limit(1);
  return row as RateHistoryRow | undefined;
}
