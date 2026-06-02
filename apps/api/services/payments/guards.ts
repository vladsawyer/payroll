import {
  assignments,
  docTasks,
  type monthlyEntries,
  paymentSplits,
  performers,
  rateCurrencies,
  rates,
} from '@payrollinc/database/schema';
import { and, eq } from 'drizzle-orm';
import type { DbHandle } from '../../lib/guards';
import { hasReadyOrPaidSplit, type Tx } from '../../lib/tx';
import { entryEditLocked } from './entries';
import { transitionsFrom } from './transitions';

/**
 * Read-only service-layer guard predicates G-a / G-b (decisions §G-19.C),
 * shared by the transition path (eg8 `changeEntryStatus`) and the read-only
 * guards endpoint (2l5 `getEntryGuards`). Pure & side-effect-free; accept a
 * `db|tx` handle so they run inside a transaction OR standalone (2l5's GET).
 * Do NOT fork these — there is one G-a and one G-b.
 */

export const blockedNoContractor = 'Не выбран плательщик';
export const blockedNoPerformer = 'Не выбран получатель';
export const blockedEdoUnsigned = 'ЭДО не подписано';

export type RatesReadiness = { ready: boolean; missing: string[] };

/** The minimal assignment shape G-a resolves currencies from. */
type AssignmentRef = { id: string };

/**
 * G-a / INV-23: TRUE iff `rates[month].work_days > 0` AND for every non-RUB
 * currency in (rate_currency, payout_currency) there EXISTS a rate_currencies
 * row with `rate > 0`. Returns `{ ready, missing }` so the UI/422 can list the
 * missing params (the disabledHint). A month with NO rates row ⇒ work_days=0
 * ⇒ not ready (G-20).
 */
export async function isRatesReady(
  handle: DbHandle,
  assignment: AssignmentRef,
  month: string
): Promise<RatesReadiness> {
  const missing: string[] = [];

  const [a] = await handle
    .select({
      rateCurrency: assignments.rateCurrency,
      payoutCurrency: assignments.payoutCurrency,
    })
    .from(assignments)
    .where(eq(assignments.id, assignment.id))
    .limit(1);
  // Defensive: an unknown assignment is simply not-ready (no currencies known).
  const needed = new Set<string>();
  if (a) {
    if (a.rateCurrency !== 'RUB') needed.add(a.rateCurrency);
    if (a.payoutCurrency !== 'RUB') needed.add(a.payoutCurrency);
  }

  const [r] = await handle.select().from(rates).where(eq(rates.month, month)).limit(1);
  const workDays = r?.workDays ?? 0;
  if (workDays <= 0) {
    missing.push('work_days');
  }

  if (r) {
    for (const code of needed) {
      const [rc] = await handle
        .select({ rate: rateCurrencies.rate })
        .from(rateCurrencies)
        .where(and(eq(rateCurrencies.ratesId, r.id), eq(rateCurrencies.currencyCode, code)))
        .limit(1);
      if (!rc || Number(rc.rate) <= 0) {
        missing.push(code);
      }
    }
  } else {
    // No rates row → every needed currency is missing too.
    for (const code of needed) missing.push(code);
  }

  return { ready: missing.length === 0, missing };
}

/** The minimal entry shape G-b reads. */
type BlockedEntry = {
  month: string;
  curatorUserId: string;
  devId: string;
  assignmentId: string;
  performerId: string | null;
};

/**
 * G-b / INV-25: returns the FIRST blocking reason (contractor → performer → EDO
 * precedence) or `null`. The contractor is the assignment-default payer
 * (`assignments.contractor_id`); the performer is on the entry
 * (`monthly_entries.performer_id`). The EDO branch fires only when the performer
 * has `edo_enabled=true` AND its `doc_tasks.edo_signed=false` for
 * `(month, curator_user_id, dev_id)`.
 */
export async function getBlockedReason(
  handle: DbHandle,
  entry: BlockedEntry
): Promise<string | null> {
  const [a] = await handle
    .select({ contractorId: assignments.contractorId })
    .from(assignments)
    .where(eq(assignments.id, entry.assignmentId))
    .limit(1);
  if (!a?.contractorId) {
    return blockedNoContractor;
  }
  if (!entry.performerId) {
    return blockedNoPerformer;
  }
  const [perf] = await handle
    .select({ edoEnabled: performers.edoEnabled })
    .from(performers)
    .where(eq(performers.id, entry.performerId))
    .limit(1);
  if (perf?.edoEnabled) {
    const [dt] = await handle
      .select({ edoSigned: docTasks.edoSigned })
      .from(docTasks)
      .where(
        and(
          eq(docTasks.month, entry.month),
          eq(docTasks.curatorUserId, entry.curatorUserId),
          eq(docTasks.devId, entry.devId)
        )
      )
      .limit(1);
    // EDO required but unsigned (or no doc_tasks row yet) → blocked.
    if (!dt || !dt.edoSigned) {
      return blockedEdoUnsigned;
    }
  }
  return null;
}

/* ====================================================================
 * F-21 (2l5) — read-only guards bundle for ONE entry
 * ==================================================================== */

export type AllowedTransitionDto = {
  to: string;
  actor: 'curator' | 'fd';
  disabled: boolean;
  disabledHint: string | null;
};

export type EntryGuardsDto = {
  is_rates_ready: RatesReadiness;
  blocked_reason: string | null;
  entry_edit_locked: boolean;
  locked_for_reset: boolean;
  allowed_transitions: AllowedTransitionDto[];
};

/** The minimal entry shape `getEntryGuards` reads. */
type EntryForGuards = typeof monthlyEntries.$inferSelect;

/**
 * F-21 aggregator. A THIN call-through that returns exactly what the underlying
 * predicates compute (no forked logic):
 *   - is_rates_ready ← G-a `isRatesReady`
 *   - blocked_reason ← G-b `getBlockedReason`
 *   - entry_edit_locked ← G-e `entryEditLocked` (anySplitExists)
 *   - locked_for_reset ← G-d `hasReadyOrPaidSplit`
 *   - allowed_transitions ← the ONE §G-19.A matrix filtered by (from, role),
 *     each annotated `disabled`/`disabledHint` from the SAME guards (so the UI
 *     never offers a state the PATCH would 422).
 */
export async function getEntryGuards(
  handle: DbHandle,
  entry: EntryForGuards,
  role: 'curator' | 'fd'
): Promise<EntryGuardsDto> {
  const ratesReady = await isRatesReady(handle, { id: entry.assignmentId }, entry.month);
  const blockedReason = await getBlockedReason(handle, entry);
  const editLocked = await entryEditLocked(handle, entry);
  const lockedForReset = await hasReadyOrPaidSplit(
    handle as unknown as Tx,
    entry.month,
    entry.devId,
    paymentSplits
  );

  const allowed: AllowedTransitionDto[] = transitionsFrom(entry.paymentStatus, role).map((t) => {
    let disabled = false;
    let disabledHint: string | null = null;
    if (t.guard === 'rates' && !ratesReady.ready) {
      disabled = true;
      disabledHint = `Не заданы параметры: ${ratesReady.missing.join(', ')}`;
    } else if (t.guard === 'blocked_reason' && blockedReason !== null) {
      disabled = true;
      disabledHint = blockedReason;
    } else if (t.guard === 'defer' && lockedForReset) {
      disabled = true;
      disabledHint = 'Есть готовые сплиты';
    }
    return { to: t.to, actor: t.actor, disabled, disabledHint };
  });

  return {
    is_rates_ready: ratesReady,
    blocked_reason: blockedReason,
    entry_edit_locked: editLocked,
    locked_for_reset: lockedForReset,
    allowed_transitions: allowed,
  };
}
