import {
  contractors,
  monthlyEntries,
  paymentSplits,
  performerContracts,
  performers,
} from '@payrollinc/database/schema';
import { displayContractor } from '@payrollinc/shared';
import { and, asc, eq } from 'drizzle-orm';
import { stampCreate } from '../../lib/audit';
import { ConflictError, NotFoundError, ValidationError } from '../../lib/errors';
import { compoundGuardUpdate, type DbHandle } from '../../lib/guards';
import { type Db, hasReadyOrPaidSplit, withMonthDevLock } from '../../lib/tx';
import { listActiveCurrencies } from '../rates';
import { displayPerformer } from './performer-display';
import {
  assertContractExists,
  assertEntrySavable,
  validateJurisdictionCurrency,
} from './split-validation';

/**
 * payroll-1uy — `payment_splits` CRUD + the S0-S6 transition matrix (FD-only).
 *
 * The split is the AUTHORITATIVE routing record (G-09): `contractor_id` +
 * `performer_id` are NOT NULL. The N:M-without-FK link to the entry is the
 * `(month, dev_id)` key, enforced HERE (service layer, G-10), not by a DB FK.
 *
 * Write paths take the cross-aggregate `(month, dev_id)` FOR UPDATE lock
 * (`withMonthDevLock`) so the create/reset preconditions are TOCTOU-safe against
 * a concurrent defer/split (INV-33). Status transitions use the optimistic
 * compound-guard (If-Match on `expectedFrom` + `version`).
 */

export type PaymentSplitRow = typeof paymentSplits.$inferSelect;

export const noEntryMessage = 'Нет выплаты для этого месяца';
export const devMismatchMessage = 'dev_id сплита не совпадает с выплатой';
export const invalidTransitionMessage = 'invalid transition';
export const lockedForResetMessage = 'Нельзя сбросить: есть готовые/оплаченные сплиты';

/**
 * The S-matrix legal transition pairs (table B has no extra preconditions):
 * not_ready↔ready, ready↔payment_ready, payment_ready↔paid (forward + rollback).
 * `deferred` is impossible — Zod rejects it before reaching here (S7/INV-17).
 */
const LEGAL_TRANSITIONS = new Set<string>([
  'not_ready>ready',
  'ready>not_ready',
  'ready>payment_ready',
  'payment_ready>ready',
  'payment_ready>paid',
  'paid>payment_ready',
]);

function isLegalTransition(from: string, to: string): boolean {
  return LEGAL_TRANSITIONS.has(`${from}>${to}`);
}

export type SplitListRow = {
  id: string;
  month: string;
  devId: string;
  contractorId: string;
  performerId: string;
  contractor: string | null;
  performer: string | null;
  amount: string;
  currency: string;
  payDate: string | null;
  status: string;
  version: number;
};

/**
 * FD aggregate view of all splits for `(month, dev_id)`, ordered by `created_at`,
 * joined to contractor + performer display names. No participant-curator filter.
 */
export async function listSplits(
  handle: DbHandle,
  args: { month: string; devId: string }
): Promise<SplitListRow[]> {
  const { month, devId } = args;
  const rows = await handle
    .select({
      id: paymentSplits.id,
      month: paymentSplits.month,
      devId: paymentSplits.devId,
      contractorId: paymentSplits.contractorId,
      performerId: paymentSplits.performerId,
      // Both name blocks + the markers `displayContractor`/`displayPerformer`
      // need to coalesce RU vs US (M1: US contractors/performers rendered blank).
      contractorJurisdiction: contractors.jurisdiction,
      contractorCompanyName: contractors.companyName,
      contractorUsCompanyName: contractors.usCompanyName,
      contractorOrgForm: contractors.orgForm,
      contractorUsOrgForm: contractors.usOrgForm,
      performerFullName: performers.fullName,
      performerUsFullName: performers.usFullName,
      performerOrgName: performers.orgName,
      amount: paymentSplits.amount,
      currency: paymentSplits.currency,
      payDate: paymentSplits.payDate,
      status: paymentSplits.status,
      version: paymentSplits.version,
    })
    .from(paymentSplits)
    .leftJoin(contractors, eq(contractors.id, paymentSplits.contractorId))
    .leftJoin(performers, eq(performers.id, paymentSplits.performerId))
    .where(and(eq(paymentSplits.month, month), eq(paymentSplits.devId, devId)))
    .orderBy(asc(paymentSplits.createdAt));
  return rows.map((r) => ({
    id: r.id,
    month: r.month,
    devId: r.devId,
    contractorId: r.contractorId,
    performerId: r.performerId,
    contractor: r.contractorJurisdiction
      ? displayContractor({
          id: r.contractorId,
          jurisdiction: r.contractorJurisdiction,
          companyName: r.contractorCompanyName,
          usCompanyName: r.contractorUsCompanyName,
          orgForm: r.contractorOrgForm,
          usOrgForm: r.contractorUsOrgForm,
        })
      : null,
    performer: displayPerformer({
      fullName: r.performerFullName,
      usFullName: r.performerUsFullName,
      orgName: r.performerOrgName,
    }),
    amount: r.amount,
    currency: r.currency,
    payDate: r.payDate,
    status: r.status,
    version: r.version,
  }));
}

/**
 * S0 / G-c: create a split for `(month, dev_id)`. Inside the (month,dev) lock:
 *   1. The `monthly_entries` row must exist (no orphan splits, G-10 rule 1).
 *   2. INV-20 entry-savable + the defensive dev_id equality (G-10 rule 2).
 *   3. Load contractor (jurisdiction) + performer (block markers); INV-12
 *      contract gate; INV-9/10/11 jurisdiction/currency gate against the month's
 *      active currencies.
 *   4. INSERT with status='not_ready', version=1, contractor_id/performer_id
 *      NOT NULL (G-09), audit-stamped.
 */
export async function createSplit(
  db: DbHandle,
  args: {
    month: string;
    devId: string;
    body: {
      contractorId: string;
      performerId: string;
      amount: string;
      currency: string;
      payDate?: string | null;
    };
    userId: string;
  }
): Promise<PaymentSplitRow> {
  const { month, devId, body, userId } = args;
  const activeCurrencies = await listActiveCurrencies(month.slice(0, 7));

  return withMonthDevLock(
    db as unknown as Db,
    { month, devId, tables: { monthlyEntries, paymentSplits } },
    async (tx) => {
      const handle = tx as unknown as DbHandle;
      // 1. Entry must exist for (month, dev) — no orphan splits (G-10 rule 1).
      const [entry] = await handle
        .select()
        .from(monthlyEntries)
        .where(and(eq(monthlyEntries.month, month), eq(monthlyEntries.devId, devId)))
        .limit(1);
      if (!entry) {
        throw new ValidationError(noEntryMessage);
      }
      // 2. INV-20 + defensive dev_id equality (G-10 rule 2).
      assertEntrySavable(entry);
      if (entry.devId !== devId) {
        throw new ValidationError(devMismatchMessage);
      }
      // 3a. Load contractor (jurisdiction) + performer (block markers).
      const [contractor] = await handle
        .select({ id: contractors.id, jurisdiction: contractors.jurisdiction })
        .from(contractors)
        .where(eq(contractors.id, body.contractorId))
        .limit(1);
      if (!contractor) {
        throw new ValidationError('Плательщик не найден');
      }
      const [performer] = await handle
        .select({ id: performers.id, orgForm: performers.orgForm, usOrgForm: performers.usOrgForm })
        .from(performers)
        .where(eq(performers.id, body.performerId))
        .limit(1);
      if (!performer) {
        throw new ValidationError('Исполнитель не найден');
      }
      // 3b. INV-12 contract gate.
      await assertContractExists(handle, {
        performerId: body.performerId,
        contractorId: body.contractorId,
        contractorJurisdiction: contractor.jurisdiction,
        performerContracts,
      });
      // 3c. INV-9/10/11 jurisdiction/currency gate.
      validateJurisdictionCurrency({
        performer,
        contractor,
        currency: body.currency,
        activeCurrencies,
      });
      // 4. INSERT the authoritative routing record (G-09).
      const [row] = await handle
        .insert(paymentSplits)
        .values({
          id: crypto.randomUUID(),
          month,
          devId,
          contractorId: body.contractorId,
          performerId: body.performerId,
          amount: body.amount,
          currency: body.currency,
          payDate: body.payDate ?? null,
          status: 'not_ready',
          version: 1,
          ...stampCreate(userId),
        })
        .returning();
      return row as PaymentSplitRow;
    }
  );
}

/** Load a split or throw 404. */
async function loadSplit(handle: DbHandle, splitId: string): Promise<PaymentSplitRow> {
  const [row] = await handle
    .select()
    .from(paymentSplits)
    .where(eq(paymentSplits.id, splitId))
    .limit(1);
  if (!row) {
    throw new NotFoundError();
  }
  return row as PaymentSplitRow;
}

/**
 * Non-status field edit (amount/currency/payDate). Re-runs the jurisdiction/
 * currency gate when the currency changes. Optimistic version PATCH (If-Match)
 * → 409 on mismatch.
 */
export async function updateSplitFields(
  db: DbHandle,
  args: {
    splitId: string;
    body: { amount?: string; currency?: string; payDate?: string | null };
    expectedVersion: number;
    userId: string;
  }
): Promise<PaymentSplitRow> {
  const { splitId, body, expectedVersion, userId } = args;
  const split = await loadSplit(db, splitId);

  // Re-validate currency against the month's jurisdiction rule when it changes.
  if (body.currency !== undefined && body.currency !== split.currency) {
    const activeCurrencies = await listActiveCurrencies(split.month.slice(0, 7));
    const [contractor] = await db
      .select({ id: contractors.id, jurisdiction: contractors.jurisdiction })
      .from(contractors)
      .where(eq(contractors.id, split.contractorId))
      .limit(1);
    const [performer] = await db
      .select({ orgForm: performers.orgForm, usOrgForm: performers.usOrgForm })
      .from(performers)
      .where(eq(performers.id, split.performerId))
      .limit(1);
    if (!contractor || !performer) {
      throw new ValidationError('Плательщик или исполнитель не найден');
    }
    validateJurisdictionCurrency({
      performer,
      contractor,
      currency: body.currency,
      activeCurrencies,
    });
  }

  const set: Record<string, unknown> = {};
  if (body.amount !== undefined) set.amount = body.amount;
  if (body.currency !== undefined) set.currency = body.currency;
  if (body.payDate !== undefined) set.payDate = body.payDate;
  if (Object.keys(set).length === 0) {
    throw new ValidationError('Нет полей для обновления');
  }

  // Optimistic version PATCH (status unchanged → guard on the CURRENT status).
  const updated = (await compoundGuardUpdate(
    db,
    paymentSplits,
    {
      id: splitId,
      expectedFrom: split.status,
      expectedVersion,
      statusColumn: paymentSplits.status,
      set,
    },
    userId
  )) as PaymentSplitRow;
  return updated;
}

/**
 * S1-S6 status transition via the compound-guard. Validates the `(from,to)` pair
 * against the S-matrix (422 «invalid transition» otherwise), then the optimistic
 * If-Match UPDATE (409 + current_state on a stale precondition).
 */
export async function transitionSplit(
  db: DbHandle,
  args: {
    splitId: string;
    from: string;
    to: string;
    version: number;
    userId: string;
  }
): Promise<PaymentSplitRow> {
  const { splitId, from, to, version, userId } = args;
  if (!isLegalTransition(from, to)) {
    throw new ValidationError(invalidTransitionMessage);
  }
  const updated = (await compoundGuardUpdate(
    db,
    paymentSplits,
    {
      id: splitId,
      expectedFrom: from,
      expectedVersion: version,
      statusColumn: paymentSplits.status,
      set: { status: to },
    },
    userId
  )) as PaymentSplitRow;
  return updated;
}

/**
 * G-d / INV-18 reset lock. Inside the (month,dev) lock, re-checks (TOCTOU-safe)
 * that NO split for `(month, dev_id)` is `payment_ready`/`paid`; if any → 422.
 * Otherwise hard-DELETEs all splits for the key (Tier-2 hard delete, INV-38).
 */
export async function deleteSplits(
  db: DbHandle,
  args: { month: string; devId: string; userId: string }
): Promise<{ deleted: number }> {
  const { month, devId } = args;
  return withMonthDevLock(
    db as unknown as Db,
    { month, devId, tables: { monthlyEntries, paymentSplits } },
    async (tx) => {
      // The lock-held re-check is the authority (INV-18).
      if (await hasReadyOrPaidSplit(tx, month, devId, paymentSplits)) {
        throw new ValidationError(lockedForResetMessage);
      }
      const deleted = await tx
        .delete(paymentSplits)
        .where(and(eq(paymentSplits.month, month), eq(paymentSplits.devId, devId)))
        .returning({ id: paymentSplits.id });
      return { deleted: deleted.length };
    }
  );
}

export { ConflictError };
