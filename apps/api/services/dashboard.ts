import {
  developers,
  docTasks,
  monthlyEntries,
  paymentSplits,
  performers,
} from '@payrollinc/database/schema';
import type { DashboardResponse, PaymentStatus } from '@payrollinc/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import { db } from '../db';

/**
 * FD dashboard month aggregates (F-31 / payroll-c85). Read-only, finance-wide
 * (no curator scoping — rbac §2.1 grants FD global read). Three sections for a
 * single month:
 *   - «По валютам»     — SUM(payment_splits.amount) GROUP BY currency (per-currency,
 *                        NEVER cross-summed — INV-31; numeric(20,4) kept as string).
 *   - «По статусам»    — COUNT monthly_entries GROUP BY payment_status, ALWAYS the 5
 *                        statuses zero-filled in fixed enum order.
 *   - «ЭДО-нотификации» — doc_tasks for the month where edo_signed=false AND the
 *                        linked performer is edo_enabled=true (the `(month, dev_id)`
 *                        bridge via payment_splits.performer_id → performers).
 *
 * `month` is `YYYY-MM`; the `date`-typed month columns store the first-of-month,
 * so we compare against `YYYY-MM-01`. `now` is injectable for the default-month
 * test.
 */

/** Fixed status order = the paymentStatus pgEnum order (zero-filled, length 5). */
const STATUS_ORDER: readonly PaymentStatus[] = [
  'not_ready',
  'ready',
  'deferred',
  'payment_ready',
  'paid',
] as const;

/** `YYYY-MM` (or undefined ⇒ current month from `now`) → `YYYY-MM`. */
function resolveMonthKey(month: string | undefined, now: Date): string {
  if (month) return month;
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** `YYYY-MM` → the first-of-month `date` literal `YYYY-MM-01`. */
function monthDate(monthKey: string): string {
  return `${monthKey}-01`;
}

export async function getDashboard(
  month?: string,
  now: Date = new Date()
): Promise<DashboardResponse> {
  const monthKey = resolveMonthKey(month, now);
  const monthFirst = monthDate(monthKey);

  // ---- «По валютам»: SUM(amount) GROUP BY currency, ordered by currency. ----
  const currencyRows = await db
    .select({
      currency: paymentSplits.currency,
      total: sql<string>`sum(${paymentSplits.amount})`,
    })
    .from(paymentSplits)
    .where(eq(paymentSplits.month, monthFirst))
    .groupBy(paymentSplits.currency)
    .orderBy(asc(paymentSplits.currency));
  const byCurrency = currencyRows.map((r) => ({ currency: r.currency, total: r.total }));

  // ---- «По статусам»: COUNT GROUP BY payment_status, zero-filled to 5. ----
  const statusRows = await db
    .select({
      status: monthlyEntries.paymentStatus,
      count: sql<number>`cast(count(*) as int)`,
    })
    .from(monthlyEntries)
    .where(eq(monthlyEntries.month, monthFirst))
    .groupBy(monthlyEntries.paymentStatus);
  const counts = new Map<PaymentStatus, number>(
    statusRows.map((r) => [r.status as PaymentStatus, r.count])
  );
  const byStatus = STATUS_ORDER.map((status) => ({
    status,
    count: counts.get(status) ?? 0,
    // monthly_entries carries no own money column; the per-status payout lives
    // on payment_splits. The primary metric is the count — total is '0' here
    // (the split-sum-by-status bridge is a Phase-2 enhancement, out of scope).
    total: '0',
  }));

  // ---- «ЭДО-нотификации»: unsigned-EDO for the month, performer edo_enabled. ----
  // Bridge doc_tasks → performer via the `(month, dev_id)` payment_split routing
  // record (payment_splits.performer_id → performers.edo_enabled). A doc_task is
  // listed iff it is unsigned AND at least one linked performer for the same
  // (month, dev_id) is edo_enabled.
  const edoRows = await db
    .selectDistinct({
      docTaskId: docTasks.id,
      devId: docTasks.devId,
      devName: developers.name,
      month: docTasks.month,
    })
    .from(docTasks)
    .innerJoin(developers, eq(developers.id, docTasks.devId))
    .innerJoin(
      paymentSplits,
      and(eq(paymentSplits.month, docTasks.month), eq(paymentSplits.devId, docTasks.devId))
    )
    .innerJoin(performers, eq(performers.id, paymentSplits.performerId))
    .where(
      and(
        eq(docTasks.month, monthFirst),
        eq(docTasks.edoSigned, false),
        eq(performers.edoEnabled, true)
      )
    )
    .orderBy(asc(developers.name));
  const edoPending = edoRows.map((r) => ({
    docTaskId: r.docTaskId,
    devId: r.devId,
    devName: r.devName,
    month: r.month,
    edoSignedAt: null as null,
  }));

  return { month: monthKey, byCurrency, byStatus, edoPending };
}
