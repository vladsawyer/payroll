import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { cbrCurrencies, prodCalendar, rateCurrencies, rates } from '@payrollinc/database/schema';
import { and, eq } from 'drizzle-orm';
import { db } from '../db';
import { makeFeedStub } from '../lib/cbr/__fixtures__/daily-feed';
import type { ServiceError } from '../lib/errors';
import {
  activateCurrency,
  applyCbrRates,
  deactivateCurrency,
  fetchCbrForMonth,
  getOrCreateRates,
  listActiveCurrencies,
  updateCurrency,
  updateRates,
} from './rates';

/**
 * Rates service (payroll-4r8 Test lists E/F/G). DB-backed; the CBR feed is
 * MOCKED via an injected fetch — no live HTTP. Each test cleans its own month.
 */

const MONTH = '2026-06';
const MONTH_DATE = '2026-06-01';

async function cleanMonth() {
  const [r] = await db.select().from(rates).where(eq(rates.month, MONTH_DATE));
  if (r) {
    await db.delete(rateCurrencies).where(eq(rateCurrencies.ratesId, r.id));
    await db.delete(rates).where(eq(rates.id, r.id));
  }
}

beforeEach(async () => {
  await cleanMonth();
  // prod_calendar suggests 19 work days for the month.
  await db
    .insert(prodCalendar)
    .values({ month: MONTH_DATE, workDays: 19 })
    .onConflictDoUpdate({ target: prodCalendar.month, set: { workDays: 19 } });
  // cbr_currencies dictionary must contain the codes we activate.
  for (const c of [
    { code: 'RUB', name: 'Российский рубль' },
    { code: 'USD', name: 'Доллар США' },
    { code: 'EUR', name: 'Евро' },
  ]) {
    await db.insert(cbrCurrencies).values(c).onConflictDoNothing();
  }
});

afterEach(async () => {
  await cleanMonth();
});

describe('getOrCreateRates lazy create (E24)', () => {
  test('inserts one row work_days=0 with empty currencies + suggested 19 + not ready', async () => {
    const result = await getOrCreateRates(MONTH);
    expect(result.rates.workDays).toBe(0);
    expect(result.currencies).toEqual([]);
    expect(result.suggestedWorkDays).toBe(19);
    expect(result.isRatesReady).toBe(false);
    const all = await db.select().from(rates).where(eq(rates.month, MONTH_DATE));
    expect(all.length).toBe(1);
  });
});

describe('getOrCreateRates idempotent (E25)', () => {
  test('twice → exactly one row; does not reset a saved work_days', async () => {
    const first = await getOrCreateRates(MONTH);
    await updateRates(MONTH, { work_days: 18 }, syntheticVersion(first.rates));
    const second = await getOrCreateRates(MONTH);
    expect(second.rates.workDays).toBe(18);
    const all = await db.select().from(rates).where(eq(rates.month, MONTH_DATE));
    expect(all.length).toBe(1);
  });
});

describe('isRatesReady (E26)', () => {
  test('false unless work_days>0 AND ≥1 active currency', async () => {
    const created = await getOrCreateRates(MONTH);
    // work_days=0, no currencies → false
    expect(created.isRatesReady).toBe(false);
    // set work_days but no currency → still false
    await updateRates(MONTH, { work_days: 19 }, syntheticVersion(created.rates));
    const afterDays = await getOrCreateRates(MONTH);
    expect(afterDays.isRatesReady).toBe(false);
    // add a currency → ready
    await activateCurrency(MONTH, 'USD');
    const ready = await getOrCreateRates(MONTH);
    expect(ready.isRatesReady).toBe(true);
  });
});

describe('suggestedWorkDays (E27)', () => {
  test('always reflects prod_calendar regardless of stored work_days', async () => {
    const created = await getOrCreateRates(MONTH);
    await updateRates(MONTH, { work_days: 5 }, syntheticVersion(created.rates));
    const after = await getOrCreateRates(MONTH);
    expect(after.suggestedWorkDays).toBe(19);
  });
});

describe('activateCurrency defaults (F28)', () => {
  test('inserts buy/sell 0 + idempotent UNIQUE(rates_id, code)', async () => {
    await getOrCreateRates(MONTH);
    const row = await activateCurrency(MONTH, 'USD');
    // buy/sell default to 0 (UR-29). The bun-sql driver serializes the exact
    // zero numeric as '0' (non-zero values pad to scale); assert the value.
    expect(Number(row.buy)).toBe(0);
    expect(Number(row.sell)).toBe(0);
    // second activate is a no-op (no duplicate, no throw)
    await activateCurrency(MONTH, 'USD');
    const list = await listActiveCurrencies(MONTH);
    expect(list.filter((c) => c === 'USD').length).toBe(1);
  });
});

describe('activateCurrency rejects unknown (F29)', () => {
  test("'ZZZ' ∉ cbr_currencies → 422", async () => {
    await getOrCreateRates(MONTH);
    let err: unknown;
    try {
      await activateCurrency(MONTH, 'ZZZ');
    } catch (e) {
      err = e;
    }
    expect((err as ServiceError)?.status).toBe(422);
  });
});

describe('updateCurrency FD edit (F30)', () => {
  test('persists rate/nominal/buy/sell exactly (string-decimal round-trip)', async () => {
    await getOrCreateRates(MONTH);
    await activateCurrency(MONTH, 'USD');
    const updated = await updateCurrency(MONTH, 'USD', {
      rate: '74.500000',
      nominal: 1,
      buy: '0.5',
      sell: '0.7',
    });
    expect(updated.rate).toBe('74.500000');
    expect(updated.buy).toBe('0.5000');
    expect(updated.sell).toBe('0.7000');
    expect(updated.nominal).toBe(1);
  });
});

describe('fetchCbrForMonth touches ONLY rate+nominal (F31)', () => {
  test('spreads + work_days unchanged; last_auto_fetch set to clock', async () => {
    const created = await getOrCreateRates(MONTH);
    await updateRates(MONTH, { work_days: 19 }, syntheticVersion(created.rates));
    await activateCurrency(MONTH, 'USD');
    await updateCurrency(MONTH, 'USD', { rate: '70', nominal: 1, buy: '0.5', sell: '0.7' });

    const now = new Date('2026-06-02T03:00:00Z');
    // feed gives USD rate 80.5 (from fixture)
    const stub = makeFeedStub({});
    await fetchCbrForMonth(MONTH, { fetchFn: stub.fetch, now });

    const [parent] = await db.select().from(rates).where(eq(rates.month, MONTH_DATE));
    const [usd] = await db
      .select()
      .from(rateCurrencies)
      .where(and(eq(rateCurrencies.ratesId, parent.id), eq(rateCurrencies.currencyCode, 'USD')));
    expect(usd.rate).toBe('80.500000');
    expect(usd.buy).toBe('0.5000'); // UNCHANGED
    expect(usd.sell).toBe('0.7000'); // UNCHANGED
    const [r] = await db.select().from(rates).where(eq(rates.month, MONTH_DATE));
    expect(r.workDays).toBe(19); // UNCHANGED
    expect(r.lastAutoFetch?.getTime()).toBe(now.getTime());
  });
});

describe('fetchCbrForMonth ignores inactive currencies (F32)', () => {
  test('EUR in feed but not active → not inserted', async () => {
    await getOrCreateRates(MONTH);
    await activateCurrency(MONTH, 'USD');
    const stub = makeFeedStub({});
    await fetchCbrForMonth(MONTH, { fetchFn: stub.fetch, now: new Date() });
    const list = await listActiveCurrencies(MONTH);
    expect(list).toContain('USD');
    expect(list).not.toContain('EUR');
  });
});

describe('fetchCbrForMonth upserts rates parent (F33)', () => {
  test('no rates row → creates parent without work_days>0', async () => {
    // No getOrCreateRates call: the parent is missing.
    const stub = makeFeedStub({});
    await fetchCbrForMonth(MONTH, { fetchFn: stub.fetch, now: new Date() });
    const [r] = await db.select().from(rates).where(eq(rates.month, MONTH_DATE));
    expect(r).toBeDefined();
    expect(r.workDays).toBe(0);
  });
});

describe('deactivateCurrency (F34)', () => {
  test('removes the rate_currencies row for the month', async () => {
    await getOrCreateRates(MONTH);
    await activateCurrency(MONTH, 'USD');
    await deactivateCurrency(MONTH, 'USD');
    const list = await listActiveCurrencies(MONTH);
    expect(list).not.toContain('USD');
  });
});

describe('listActiveCurrencies contract (G35/G36)', () => {
  test('returns exactly the activated codes; non-activated cbr code absent', async () => {
    await getOrCreateRates(MONTH);
    await activateCurrency(MONTH, 'RUB');
    await activateCurrency(MONTH, 'USD');
    const list = await listActiveCurrencies(MONTH);
    expect(list.sort()).toEqual(['RUB', 'USD']);
    expect(list).not.toContain('EUR');
  });

  test('G36: [] for a lazy month with no activated currencies', async () => {
    await getOrCreateRates(MONTH);
    expect(await listActiveCurrencies(MONTH)).toEqual([]);
  });
});

describe('applyCbrRates shared writer (cron + manual)', () => {
  test('updates only active rate+nominal from a parsed feed; RUB stays 1/1', async () => {
    const created = await getOrCreateRates(MONTH);
    await updateRates(MONTH, { work_days: 19 }, syntheticVersion(created.rates));
    await activateCurrency(MONTH, 'RUB');
    await activateCurrency(MONTH, 'USD');
    await updateCurrency(MONTH, 'USD', { rate: '70', nominal: 1, buy: '0.5', sell: '0.7' });

    const stub = makeFeedStub({});
    const feed = await (await import('../lib/cbr/client')).fetchCbrDaily(stub.fetch);
    const now = new Date('2026-06-15T03:00:00Z');
    await applyCbrRates(MONTH_DATE, feed, now);

    const rows = await db
      .select()
      .from(rateCurrencies)
      .innerJoin(rates, eq(rateCurrencies.ratesId, rates.id))
      .where(eq(rates.month, MONTH_DATE));
    const usd = rows.find((x) => x.rate_currencies.currencyCode === 'USD')!.rate_currencies;
    const rub = rows.find((x) => x.rate_currencies.currencyCode === 'RUB')!.rate_currencies;
    expect(usd.rate).toBe('80.500000');
    expect(usd.buy).toBe('0.5000'); // untouched
    expect(rub.rate).toBe('1.000000'); // RUB stays 1/1
    expect(rub.nominal).toBe(1);
  });
});

/** The route's optimistic-lock token = updatedAt epoch ms (rates has no version col). */
function syntheticVersion(r: { updatedAt: Date }): number {
  return r.updatedAt.getTime();
}
