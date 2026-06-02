import { rateCurrencies, rates } from '@payrollinc/database/schema';
import { eq } from 'drizzle-orm';
import type { DbHandle } from '../../lib/guards';
import {
  type CurrencyMap,
  type CurrencyRate,
  calcPayout,
  formatMoney,
  type PayoutKind,
} from '../../lib/money';
import { getEffectiveAssignmentRate } from '../effective-rate';

/**
 * Payout computation for the payments table (8uk «К выплате» + the calc
 * breakdown modal). Reuses the ONE money layer (`calcPayout`/`convertCurrency`)
 * and the assignment effective-rate resolver (INV-27, YYYY-MM-01 anchor — NOT
 * the member's YYYY-MM-15, guards FACT-020).
 *
 * When currencies are not active for the month (RUB-only needs none) the payout
 * surfaces gracefully as `0` with `currenciesReady=false` (the is_rates_ready
 * guard governs STATUS, not display — F-17). A missing/zero effective rate or a
 * monthly rate with workDays<=0 also degrades to 0 rather than throwing.
 */

export type CurrencyMapResult = { map: CurrencyMap; ready: boolean };

/** Build the month's CurrencyMap from active rate_currencies (RUB is implicit). */
export async function loadCurrencyMap(
  handle: DbHandle,
  month: string
): Promise<{ map: CurrencyMap; workDays: number; ratesExists: boolean }> {
  const [r] = await handle.select().from(rates).where(eq(rates.month, month)).limit(1);
  if (!r) {
    return { map: {}, workDays: 0, ratesExists: false };
  }
  const rcs = await handle.select().from(rateCurrencies).where(eq(rateCurrencies.ratesId, r.id));
  const map: CurrencyMap = {};
  for (const rc of rcs) {
    map[rc.currencyCode] = {
      rate: rc.rate,
      nominal: rc.nominal,
      buy: rc.buy,
      sell: rc.sell,
    } satisfies CurrencyRate;
  }
  return { map, workDays: r.workDays, ratesExists: true };
}

/** Are all non-RUB currencies needed for this conversion active with rate>0? */
function currenciesReadyFor(
  map: CurrencyMap,
  rateCurrency: string,
  payoutCurrency: string
): boolean {
  for (const code of new Set([rateCurrency, payoutCurrency])) {
    if (code === 'RUB') continue;
    const rc = map[code];
    if (!rc || Number(rc.rate) <= 0) return false;
  }
  return true;
}

export type PayoutBreakdown = {
  /** Resolved effective rate (string-decimal) at the assignment anchor. */
  rate: string | null;
  rateCurrency: string;
  payoutCurrency: string;
  kind: PayoutKind;
  workDays: number;
  worked: string;
  /** Final payout in payout currency (string), or '0' when not computable. */
  payout: string;
  /** False when the required currencies/work_days are missing for the month. */
  currenciesReady: boolean;
};

export type ComputedPayout = {
  /** Effective assignment rate (string), or null when no history precedes. */
  rate: string | null;
  rateType: PayoutKind;
  rateCurrency: string;
  payoutCurrency: string;
  payout: string;
  breakdown: PayoutBreakdown;
};

/**
 * Resolve the effective assignment rate + compute the month's payout for an
 * entry's `(assignment, month, worked)`. Degrades gracefully to `0` /
 * `currenciesReady=false` instead of throwing when the month's rates/currencies
 * are not set up.
 */
export async function computeEntryPayout(
  handle: DbHandle,
  args: {
    assignmentId: string;
    month: string;
    worked: string;
    rateType: PayoutKind;
    payoutCurrency: string;
  }
): Promise<ComputedPayout> {
  const { assignmentId, month, worked, rateType, payoutCurrency } = args;
  // `month` is a 'YYYY-MM-DD' date; the rate resolver wants a 'YYYY-MM' key
  // (it re-appends the -01 anchor, INV-27). loadCurrencyMap keys on the full date.
  const monthKeyYYYYMM = month.slice(0, 7);
  const effective = await getEffectiveAssignmentRate(assignmentId, monthKeyYYYYMM, handle);
  const rate = effective?.rate ?? null;
  const rateCurrency = effective?.rateCurrency ?? payoutCurrency;
  const { map, workDays } = await loadCurrencyMap(handle, month);
  const ready = currenciesReadyFor(map, rateCurrency, payoutCurrency);

  let payout = '0';
  const computable =
    rate !== null && Number(rate) > 0 && ready && (rateType === 'hourly' || workDays > 0);
  if (computable && rate !== null) {
    payout = formatMoney(
      calcPayout(rateType, rate, workDays, worked, rateCurrency, payoutCurrency, map)
    );
  }

  return {
    rate,
    rateType,
    rateCurrency,
    payoutCurrency,
    payout,
    breakdown: {
      rate,
      rateCurrency,
      payoutCurrency,
      kind: rateType,
      workDays,
      worked,
      payout,
      currenciesReady: computable,
    },
  };
}
