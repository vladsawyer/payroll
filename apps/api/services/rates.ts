import { randomUUID } from 'node:crypto';
import { cbrCurrencies, prodCalendar, rateCurrencies, rates } from '@payrollinc/database/schema';
import { and, asc, eq } from 'drizzle-orm';
import { db } from '../db';
import { type CbrFeed, type FetchFn, fetchCbrDaily, rateForCurrency } from '../lib/cbr/client';
import { ConflictError, NotFoundError, ValidationError } from '../lib/errors';

/**
 * Rates feature service (payroll-4r8 / F-29). Per-month `rates` (work_days) +
 * active `rate_currencies` (rate/nominal/buy/sell), lazy get-or-create
 * (ON CONFLICT DO NOTHING, G-20), currency activate/update/deactivate, and the
 * manual CBR trigger. `applyCbrRates` is the SHARED writer the cron
 * (payroll-e9r) reuses, so manual and cron paths are byte-identical and both
 * honour "spreads/work_days untouched" (G-20).
 *
 * Optimistic concurrency: `rates` has no `version` column, so the lock token is
 * `updated_at` epoch ms. A PATCH guards on `WHERE month=? AND updated_at=token`;
 * a mismatch re-reads and throws ConflictError(current_state).
 */

export type RatesRow = typeof rates.$inferSelect;
export type RateCurrencyRow = typeof rateCurrencies.$inferSelect;

export type RatesView = {
  rates: RatesRow;
  currencies: RateCurrencyRow[];
  /** prod_calendar[month].work_days, or null if no calendar row. */
  suggestedWorkDays: number | null;
  /** G-a/INV-23: work_days>0 AND ≥1 active currency. */
  isRatesReady: boolean;
};

export const unknownCurrencyMessage = 'неизвестная валюта';

/** Normalize a 'YYYY-MM' month param to the first-of-month 'YYYY-MM-DD' (ED-008). */
export function monthToDate(month: string): string {
  // Accepts 'YYYY-MM' or a full 'YYYY-MM-DD' and pins to the first of the month.
  const [y, m] = month.split('-');
  return `${y}-${m}-01`;
}

/** Read the prod_calendar suggestion for a month (null if absent). */
async function suggestedWorkDays(monthDate: string): Promise<number | null> {
  const [pc] = await db.select().from(prodCalendar).where(eq(prodCalendar.month, monthDate));
  return pc ? pc.workDays : null;
}

/** Active currency rows for a month's rates row. */
async function currenciesFor(ratesId: string): Promise<RateCurrencyRow[]> {
  return db
    .select()
    .from(rateCurrencies)
    .where(eq(rateCurrencies.ratesId, ratesId))
    .orderBy(rateCurrencies.currencyCode);
}

function computeReady(workDays: number, currencyCount: number): boolean {
  return workDays > 0 && currencyCount > 0;
}

/**
 * Lazy get-or-create the rates row for a month (G-20). Idempotent: a second call
 * never duplicates the row nor resets `work_days`. Returns the row joined with
 * its active currencies + the prod_calendar suggestion + readiness flag.
 */
export async function getOrCreateRates(month: string): Promise<RatesView> {
  const monthDate = monthToDate(month);
  // Stamp created/updated with a ms-precision Date (NOT the DB's microsecond
  // now()) so the `updated_at` optimistic-lock token round-trips exactly through
  // a JS Date (Drizzle truncates to ms; a microsecond default would never match
  // a `WHERE updated_at = <token>` guard).
  const now = new Date();
  await db
    .insert(rates)
    .values({ id: randomUUID(), month: monthDate, workDays: 0, createdAt: now, updatedAt: now })
    .onConflictDoNothing({ target: rates.month });
  const [row] = await db.select().from(rates).where(eq(rates.month, monthDate));
  const currencies = await currenciesFor(row.id);
  return {
    rates: row,
    currencies,
    suggestedWorkDays: await suggestedWorkDays(monthDate),
    isRatesReady: computeReady(row.workDays, currencies.length),
  };
}

/**
 * PATCH the rates row's `work_days` under optimistic concurrency. `expectedToken`
 * is the `updated_at` epoch ms returned by the prior GET. Mismatch / missing →
 * ConflictError(current_state). Returns the refreshed view.
 */
export async function updateRates(
  month: string,
  patch: { work_days: number },
  expectedToken: number,
  userId?: string
): Promise<RatesView> {
  const monthDate = monthToDate(month);
  const [existing] = await db.select().from(rates).where(eq(rates.month, monthDate));
  if (!existing) {
    throw new NotFoundError('Параметры расчёта не найдены');
  }
  // If-Match: the caller's token must match the row's current updated_at epoch.
  if (existing.updatedAt.getTime() !== expectedToken) {
    const currencies = await currenciesFor(existing.id);
    throw new ConflictError({
      rates: existing,
      currencies,
      version: existing.updatedAt.getTime(),
    });
  }
  // Compound-guard the write on the SAME updated_at so a concurrent edit between
  // the read and the write (TOCTOU) still loses → 0 rows → ConflictError. The
  // new updated_at is a ms-precision Date so the next token round-trips exactly.
  const updated = await db
    .update(rates)
    .set({ workDays: patch.work_days, updatedAt: new Date(), updatedBy: userId ?? null })
    .where(and(eq(rates.id, existing.id), eq(rates.updatedAt, existing.updatedAt)))
    .returning();
  if (updated.length !== 1) {
    const [current] = await db.select().from(rates).where(eq(rates.id, existing.id));
    const currencies = current ? await currenciesFor(current.id) : [];
    throw new ConflictError({
      rates: current,
      currencies,
      version: current ? current.updatedAt.getTime() : null,
    });
  }
  const currencies = await currenciesFor(updated[0].id);
  return {
    rates: updated[0],
    currencies,
    suggestedWorkDays: await suggestedWorkDays(monthDate),
    isRatesReady: computeReady(updated[0].workDays, currencies.length),
  };
}

/** Validate a code is a known cbr_currency (422 otherwise). */
async function assertKnownCurrency(code: string): Promise<void> {
  const [c] = await db.select().from(cbrCurrencies).where(eq(cbrCurrencies.code, code));
  if (!c) {
    throw new ValidationError(unknownCurrencyMessage);
  }
}

/**
 * Activate a currency for a month (UR-29). Defaults `buy=0`, `sell=0`,
 * `rate`/`nominal` left at their column defaults (0 / 1). Idempotent via the
 * UNIQUE(rates_id, currency_code) index (a re-activate is a no-op, returning the
 * existing row).
 */
export async function activateCurrency(month: string, code: string): Promise<RateCurrencyRow> {
  await assertKnownCurrency(code);
  const { rates: row } = await getOrCreateRates(month);
  // Activate with UR-29 defaults: rate/nominal from latest-known-or-0, buy/sell 0.
  // Write the spreads explicitly (not via the column DEFAULT) so they round-trip
  // as scale-4 strings ('0.0000') instead of the literal default ('0').
  await db
    .insert(rateCurrencies)
    .values({
      id: randomUUID(),
      ratesId: row.id,
      currencyCode: code,
      rate: '0',
      nominal: 1,
      buy: '0',
      sell: '0',
    })
    .onConflictDoNothing({ target: [rateCurrencies.ratesId, rateCurrencies.currencyCode] });
  const [rc] = await db
    .select()
    .from(rateCurrencies)
    .where(and(eq(rateCurrencies.ratesId, row.id), eq(rateCurrencies.currencyCode, code)));
  return rc;
}

/** FD edit of an active currency's rate/nominal/buy/sell. */
export async function updateCurrency(
  month: string,
  code: string,
  patch: { rate?: string; nominal?: number; buy?: string; sell?: string }
): Promise<RateCurrencyRow> {
  const monthDate = monthToDate(month);
  const [row] = await db.select().from(rates).where(eq(rates.month, monthDate));
  if (!row) {
    throw new NotFoundError('Параметры расчёта не найдены');
  }
  const set: Record<string, unknown> = {};
  if (patch.rate !== undefined) set.rate = patch.rate;
  if (patch.nominal !== undefined) set.nominal = patch.nominal;
  if (patch.buy !== undefined) set.buy = patch.buy;
  if (patch.sell !== undefined) set.sell = patch.sell;
  const updated = await db
    .update(rateCurrencies)
    .set(set)
    .where(and(eq(rateCurrencies.ratesId, row.id), eq(rateCurrencies.currencyCode, code)))
    .returning();
  if (updated.length !== 1) {
    throw new NotFoundError('Валюта не активна в этом месяце');
  }
  return updated[0];
}

/** Deactivate (remove) a currency from a month. */
export async function deactivateCurrency(month: string, code: string): Promise<void> {
  const monthDate = monthToDate(month);
  const [row] = await db.select().from(rates).where(eq(rates.month, monthDate));
  if (!row) {
    throw new NotFoundError('Параметры расчёта не найдены');
  }
  await db
    .delete(rateCurrencies)
    .where(and(eq(rateCurrencies.ratesId, row.id), eq(rateCurrencies.currencyCode, code)));
}

/**
 * The set of active currency codes for a month (consumed by payment splits,
 * payroll-69n, to gate the payout-currency picker). Empty for a lazy month with
 * no activated currencies.
 */
export async function listActiveCurrencies(month: string): Promise<string[]> {
  const monthDate = monthToDate(month);
  const [row] = await db.select().from(rates).where(eq(rates.month, monthDate));
  if (!row) {
    return [];
  }
  const rows = await db
    .select({ code: rateCurrencies.currencyCode })
    .from(rateCurrencies)
    .where(eq(rateCurrencies.ratesId, row.id));
  return rows.map((r) => r.code);
}

/** The full cbr_currencies dictionary (code + ru name), for the FD picker. */
export async function listCbrCurrencies(): Promise<{ code: string; name: string }[]> {
  return db
    .select({ code: cbrCurrencies.code, name: cbrCurrencies.name })
    .from(cbrCurrencies)
    .orderBy(asc(cbrCurrencies.code));
}

/**
 * SHARED CBR writer (G-20). Upserts the rates parent (ON CONFLICT DO NOTHING,
 * never sets work_days>0), then for each ACTIVE currency updates ONLY
 * `rate`+`nominal` from the feed (RUB stays 1/1), and sets
 * `rates.last_auto_fetch = now`. NEVER writes buy/sell/work_days/prod_calendar.
 * Reused identically by the manual trigger and the daily cron.
 */
export async function applyCbrRates(monthDate: string, feed: CbrFeed, now: Date): Promise<void> {
  // Ensure a parent exists (without forcing work_days>0). ms-precision stamps so
  // the optimistic-lock token stays comparable (see getOrCreateRates).
  await db
    .insert(rates)
    .values({ id: randomUUID(), month: monthDate, workDays: 0, createdAt: now, updatedAt: now })
    .onConflictDoNothing({ target: rates.month });
  const [row] = await db.select().from(rates).where(eq(rates.month, monthDate));
  const active = await currenciesFor(row.id);
  for (const rc of active) {
    const r = rateForCurrency(feed, rc.currencyCode);
    if (!r) continue; // currency not in the feed (and not RUB) → leave untouched
    await db
      .update(rateCurrencies)
      .set({ rate: r.rate.toString(), nominal: r.nominal })
      .where(eq(rateCurrencies.id, rc.id));
  }
  await db.update(rates).set({ lastAutoFetch: now }).where(eq(rates.id, row.id));
}

/**
 * Manual CBR trigger for a single month (FD button). Fetches the current-day
 * feed (injectable for tests), then delegates to the shared `applyCbrRates`
 * writer. `now` is injectable for the `last_auto_fetch` stamp.
 */
export async function fetchCbrForMonth(
  month: string,
  opts: { fetchFn?: FetchFn; now?: Date } = {}
): Promise<void> {
  const monthDate = monthToDate(month);
  const feed = await fetchCbrDaily(opts.fetchFn ?? fetch);
  await applyCbrRates(monthDate, feed, opts.now ?? new Date());
}
