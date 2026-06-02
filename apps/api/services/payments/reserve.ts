import { assignments, developers, monthlyEntries, projects } from '@payrollinc/database/schema';
import { and, eq } from 'drizzle-orm';
import type { DbHandle } from '../../lib/guards';
import { computeEntryPayout } from './payout';

/**
 * «Резерв выплат» panel data (payroll-3xp / F-18). Single-month, curator-scoped
 * (G-01):
 *   - outgoing = own entries with `payment_status='deferred'` in `month`
 *     (deferring OUT of this month).
 *   - incoming = own entries with `deferred_to_month=month` (deferred INTO this
 *     month from an earlier source).
 * `amount` is always computed at the SOURCE month's rate/currency/worked (where
 * `worked` lives), via the shared calc.
 */

export type ReserveLine = {
  entry_id: string;
  developer: string;
  project: string;
  amount: string;
  currency: string;
  source_month: string;
  target_month: string;
};

export type Reserve = { incoming: ReserveLine[]; outgoing: ReserveLine[] };

type Row = {
  id: string;
  month: string;
  deferredToMonth: string | null;
  assignmentId: string;
  worked: string;
  rateType: 'monthly' | 'hourly';
  payoutCurrency: string;
  developer: string;
  project: string;
};

async function toLine(handle: DbHandle, r: Row): Promise<ReserveLine> {
  const computed = await computeEntryPayout(handle, {
    assignmentId: r.assignmentId,
    month: r.month, // SOURCE month
    worked: r.worked,
    rateType: r.rateType,
    payoutCurrency: r.payoutCurrency,
  });
  return {
    entry_id: r.id,
    developer: r.developer,
    project: r.project,
    amount: computed.payout,
    currency: r.payoutCurrency,
    source_month: r.month,
    target_month: r.deferredToMonth ?? '',
  };
}

const baseSelect = {
  id: monthlyEntries.id,
  month: monthlyEntries.month,
  deferredToMonth: monthlyEntries.deferredToMonth,
  assignmentId: monthlyEntries.assignmentId,
  worked: monthlyEntries.worked,
  rateType: assignments.rateType,
  payoutCurrency: assignments.payoutCurrency,
  developer: developers.name,
  project: projects.name,
};

export async function getReserve(
  handle: DbHandle,
  args: { curatorUserId: string; month: string }
): Promise<Reserve> {
  const { curatorUserId, month } = args;

  const outgoingRows = await handle
    .select(baseSelect)
    .from(monthlyEntries)
    .innerJoin(assignments, eq(assignments.id, monthlyEntries.assignmentId))
    .innerJoin(developers, eq(developers.id, monthlyEntries.devId))
    .innerJoin(projects, eq(projects.id, assignments.projectId))
    .where(
      and(
        eq(monthlyEntries.curatorUserId, curatorUserId),
        eq(monthlyEntries.month, month),
        eq(monthlyEntries.paymentStatus, 'deferred')
      )
    );

  const incomingRows = await handle
    .select(baseSelect)
    .from(monthlyEntries)
    .innerJoin(assignments, eq(assignments.id, monthlyEntries.assignmentId))
    .innerJoin(developers, eq(developers.id, monthlyEntries.devId))
    .innerJoin(projects, eq(projects.id, assignments.projectId))
    .where(
      and(
        eq(monthlyEntries.curatorUserId, curatorUserId),
        eq(monthlyEntries.deferredToMonth, month)
      )
    );

  const outgoing: ReserveLine[] = [];
  for (const r of outgoingRows) outgoing.push(await toLine(handle, r));
  const incoming: ReserveLine[] = [];
  for (const r of incomingRows) incoming.push(await toLine(handle, r));

  return { incoming, outgoing };
}
