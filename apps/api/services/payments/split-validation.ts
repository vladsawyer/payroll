import { hasRuBlock, hasUsBlock } from '@payrollinc/shared';
import { and, eq } from 'drizzle-orm';
import { ValidationError } from '../../lib/errors';
import type { DbHandle } from '../../lib/guards';

/**
 * payroll-1uy — the G-c split-save heart. Pure, DB-free predicates (except
 * `assertContractExists`, a point lookup) so the jurisdiction/currency matrix is
 * unit-testable without a live DB. The 422 `reason` strings are load-bearing —
 * the SplitUI surfaces them verbatim — so they live as named constants.
 *
 * Block presence (G-08, INV-13): a performer holds the RU block IFF `org_form`
 * is set and the US block IFF `us_org_form` is set (reuses the shared
 * `hasRuBlock`/`hasUsBlock` predicates — the single source of truth).
 */

export const ruOnlyCurrencyMessage = 'RU-исполнителю можно только RUB';
export const usNoRubMessage = 'US-исполнителю нельзя RUB';
export const inactiveCurrencyMessage = 'Валюта не активна в этом месяце';
export const noContractMessage = 'Нет действующего договора для этой пары';
export const entryNotSavableMessage = 'Выплата не готова к разнесению';

export type BlockPresence = 'ruOnly' | 'usOnly' | 'both' | 'neither';

/** A performer's block markers (camelCase OR snake_case accepted via shared). */
type PerformerBlocks = {
  orgForm?: unknown;
  org_form?: unknown;
  usOrgForm?: unknown;
  us_org_form?: unknown;
};

/**
 * G-08 block-presence classification. `ruOnly` (RU block, no US), `usOnly`
 * (US block, no RU), `both`, or `neither`.
 */
export function classifyBlockPresence(performer: PerformerBlocks): BlockPresence {
  const ru = hasRuBlock(performer);
  const us = hasUsBlock(performer);
  if (ru && us) return 'both';
  if (ru) return 'ruOnly';
  if (us) return 'usOnly';
  return 'neither';
}

/**
 * INV-9/10/11 (G-08): validate the split's currency against the performer's
 * block presence + the contractor's jurisdiction + the month's active
 * currencies. Throws `ValidationError(422, reason)` on the first failing rule.
 *
 * - INV-9:  RU-only performer + RU contractor → currency MUST be RUB.
 * - INV-10: US-only performer + US contractor → currency MUST NOT be RUB.
 * - INV-11: every other case (both/neither, or a jurisdiction mismatch) is gated
 *           ONLY by the active-currency rule (currency ∈ activeCurrencies).
 *
 * The active-currency rule is the floor and applies in ALL cases — even when the
 * jurisdiction rule passed (so RU/RU + RUB still fails if RUB is not active).
 */
export function validateJurisdictionCurrency(args: {
  performer: PerformerBlocks;
  contractor: { jurisdiction: 'RU' | 'US' };
  currency: string;
  activeCurrencies: string[];
}): void {
  const { performer, contractor, currency, activeCurrencies } = args;
  const presence = classifyBlockPresence(performer);

  // INV-9: RU-only performer paid by an RU contractor → RUB only.
  if (presence === 'ruOnly' && contractor.jurisdiction === 'RU' && currency !== 'RUB') {
    throw new ValidationError(ruOnlyCurrencyMessage);
  }
  // INV-10: US-only performer paid by a US contractor → never RUB.
  if (presence === 'usOnly' && contractor.jurisdiction === 'US' && currency === 'RUB') {
    throw new ValidationError(usNoRubMessage);
  }
  // INV-11 floor (all cases): the currency must be active for the month.
  if (!activeCurrencies.includes(currency)) {
    throw new ValidationError(inactiveCurrencyMessage);
  }
}

/**
 * INV-20: an entry is savable (splits may be created/edited) iff its
 * `paymentStatus` is NOT in {not_ready, deferred}. Throws 422 otherwise.
 */
export function assertEntrySavable(entry: { paymentStatus: string }): void {
  if (entry.paymentStatus === 'not_ready' || entry.paymentStatus === 'deferred') {
    throw new ValidationError(entryNotSavableMessage);
  }
}

/**
 * INV-12: a `performer_contracts` row must exist for `(performerId,
 * contractorId, jurisdiction)` with `contract_exists = true` and a matching
 * jurisdiction. UNIQUE(performer_id, contractor_id, jurisdiction) makes this a
 * point lookup (idx_pc_performer). Throws 422 «Нет действующего договора …»
 * when absent / not active / jurisdiction-mismatched.
 *
 * Takes the schema's `performerContracts` table so it composes with the test
 * mirror; the live `performer_contracts` table is passed in production.
 */
export async function assertContractExists(
  handle: DbHandle,
  args: {
    performerId: string;
    contractorId: string;
    contractorJurisdiction: 'RU' | 'US';
    // biome-ignore lint/suspicious/noExplicitAny: a minimal Drizzle table shape; the production schema table is passed at the call site.
    performerContracts: any;
  }
): Promise<void> {
  const { performerId, contractorId, contractorJurisdiction, performerContracts } = args;
  const rows = await handle
    .select({ contractExists: performerContracts.contractExists })
    .from(performerContracts)
    .where(
      and(
        eq(performerContracts.performerId, performerId),
        eq(performerContracts.contractorId, contractorId),
        eq(performerContracts.jurisdiction, contractorJurisdiction)
      )
    )
    .limit(1);
  const row = rows[0];
  if (!row || row.contractExists !== true) {
    throw new ValidationError(noContractMessage);
  }
}
