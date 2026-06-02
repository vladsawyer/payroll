import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { cbrCurrencies, prodCalendar, rateCurrencies, rates } from '@payrollinc/database/schema';
import { eq } from 'drizzle-orm';
import { db } from '../../db';
import { cbrDailyFixture } from '../../lib/cbr/__fixtures__/daily-feed';
import { type SeededUser, seedUserWithSession } from '../../test-helpers/auth';

/**
 * Rates routes integration (payroll-4r8 Test list H). RBAC (FD R/W, curator R),
 * lazy GET, If-Match PATCH, currency activate/update, and the manual CBR trigger
 * with a MOCKED feed — no live HTTP.
 *
 * The CBR feed is mocked by stubbing `globalThis.fetch` (the real CBR client
 * uses the global fetch by default) rather than `mock.module` — a module mock
 * persists process-globally in Bun and would poison the real-client tests that
 * run in other files. `cbrImpl` is swapped per test and the original fetch is
 * restored in afterAll.
 */

const realFetch = globalThis.fetch;
let cbrImpl: () => Promise<unknown> = async () => cbrDailyFixture;
// Intercept ONLY cbr-xml-daily.ru requests; everything else hits the real fetch.
globalThis.fetch = (async (
  input: Parameters<typeof fetch>[0],
  init?: Parameters<typeof fetch>[1]
) => {
  const url = typeof input === 'string' ? input : input.toString();
  if (url.includes('cbr-xml-daily.ru')) {
    const body = await cbrImpl(); // may throw to simulate a network failure
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }
  return realFetch(input, init);
}) as typeof fetch;

const app = (await import('../../app')).default;

const MONTH = '2026-06';
const MONTH_DATE = '2026-06-01';

let fd: SeededUser;
let curator: SeededUser;

async function cleanMonth() {
  const [r] = await db.select().from(rates).where(eq(rates.month, MONTH_DATE));
  if (r) {
    await db.delete(rateCurrencies).where(eq(rateCurrencies.ratesId, r.id));
    await db.delete(rates).where(eq(rates.id, r.id));
  }
}

beforeAll(async () => {
  fd = await seedUserWithSession('fd');
  curator = await seedUserWithSession('curator');
});

afterAll(async () => {
  await fd.cleanup();
  await curator.cleanup();
  globalThis.fetch = realFetch; // restore the global fetch for other suites
});

beforeEach(async () => {
  await cleanMonth();
  await db
    .insert(prodCalendar)
    .values({ month: MONTH_DATE, workDays: 19 })
    .onConflictDoUpdate({ target: prodCalendar.month, set: { workDays: 19 } });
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
  cbrImpl = async () => cbrDailyFixture;
});

function authed(path: string, cookie: string, init: RequestInit = {}) {
  return app.request(path, {
    ...init,
    headers: { 'content-type': 'application/json', cookie, ...(init.headers ?? {}) },
  });
}

describe('GET /cbr-currencies (dictionary)', () => {
  test('returns the cbr_currencies list for the FD picker', async () => {
    const res = await authed('/api/v1/cbr-currencies', fd.cookie);
    expect(res.status).toBe(200);
    const { currencies } = (await res.json()) as { currencies: { code: string; name: string }[] };
    const codes = currencies.map((c) => c.code);
    expect(codes).toContain('USD');
    expect(codes).toContain('RUB');
  });

  test('curator may read the dictionary; unauthenticated → 401', async () => {
    expect((await authed('/api/v1/cbr-currencies', curator.cookie)).status).toBe(200);
    expect((await app.request('/api/v1/cbr-currencies')).status).toBe(401);
  });
});

describe('GET /rates/:month (H37/H38/H39)', () => {
  test('FD → 200, lazily creates the row, returns version', async () => {
    const res = await authed(`/api/v1/rates/${MONTH}`, fd.cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      rates: { workDays: number };
      currencies: unknown[];
      suggestedWorkDays: number;
      isRatesReady: boolean;
      version: number;
    };
    expect(body.suggestedWorkDays).toBe(19);
    expect(body.isRatesReady).toBe(false);
    expect(typeof body.version).toBe('number');
    const all = await db.select().from(rates).where(eq(rates.month, MONTH_DATE));
    expect(all.length).toBe(1);
  });

  test('H38: curator → 200 read; write attempts → 403', async () => {
    expect((await authed(`/api/v1/rates/${MONTH}`, curator.cookie)).status).toBe(200);
    expect(
      (
        await authed(`/api/v1/rates/${MONTH}`, curator.cookie, {
          method: 'PATCH',
          headers: { 'If-Match': '0' },
          body: JSON.stringify({ work_days: 19 }),
        })
      ).status
    ).toBe(403);
    expect(
      (
        await authed(`/api/v1/rates/${MONTH}/currencies`, curator.cookie, {
          method: 'POST',
          body: JSON.stringify({ currency_code: 'USD' }),
        })
      ).status
    ).toBe(403);
    expect(
      (await authed(`/api/v1/rates/${MONTH}/fetch-cbr`, curator.cookie, { method: 'POST' })).status
    ).toBe(403);
  });

  test('H39: unauthenticated → 401', async () => {
    expect((await app.request(`/api/v1/rates/${MONTH}`)).status).toBe(401);
  });
});

describe('PATCH /rates/:month If-Match (H40/H41/H42)', () => {
  test('H40: happy path with current version → 200, work_days set', async () => {
    const get = await authed(`/api/v1/rates/${MONTH}`, fd.cookie);
    const { version } = (await get.json()) as { version: number };
    const res = await authed(`/api/v1/rates/${MONTH}`, fd.cookie, {
      method: 'PATCH',
      headers: { 'If-Match': String(version) },
      body: JSON.stringify({ work_days: 19 }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { rates: { workDays: number }; isRatesReady: boolean };
    expect(body.rates.workDays).toBe(19);
    expect(body.isRatesReady).toBe(false); // no currency yet
  });

  test('H41: stale version → 409 with current_state', async () => {
    await authed(`/api/v1/rates/${MONTH}`, fd.cookie); // create
    const res = await authed(`/api/v1/rates/${MONTH}`, fd.cookie, {
      method: 'PATCH',
      headers: { 'If-Match': '1' }, // bogus stale token
      body: JSON.stringify({ work_days: 19 }),
    });
    expect(res.status).toBe(409);
    const body = (await res.json()) as { current_state: unknown };
    expect(body.current_state).toBeDefined();
  });

  test('H42: missing If-Match → 428; invalid work_days → 422', async () => {
    const get = await authed(`/api/v1/rates/${MONTH}`, fd.cookie);
    const { version } = (await get.json()) as { version: number };
    const noIfMatch = await authed(`/api/v1/rates/${MONTH}`, fd.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ work_days: 19 }),
    });
    expect(noIfMatch.status).toBe(428);
    const bad = await authed(`/api/v1/rates/${MONTH}`, fd.cookie, {
      method: 'PATCH',
      headers: { 'If-Match': String(version) },
      body: JSON.stringify({ work_days: -1 }),
    });
    expect(bad.status).toBe(422);
  });
});

describe('currency routes (H43/H44)', () => {
  test('H43: activate → 200, buy/sell 0; unknown → 422; double idempotent', async () => {
    await authed(`/api/v1/rates/${MONTH}`, fd.cookie);
    const res = await authed(`/api/v1/rates/${MONTH}/currencies`, fd.cookie, {
      method: 'POST',
      body: JSON.stringify({ currency_code: 'USD' }),
    });
    expect([200, 201]).toContain(res.status);
    const body = (await res.json()) as { buy: string; sell: string };
    expect(Number(body.buy)).toBe(0);
    expect(Number(body.sell)).toBe(0);

    const unknown = await authed(`/api/v1/rates/${MONTH}/currencies`, fd.cookie, {
      method: 'POST',
      body: JSON.stringify({ currency_code: 'ZZZ' }),
    });
    expect(unknown.status).toBe(422);

    const again = await authed(`/api/v1/rates/${MONTH}/currencies`, fd.cookie, {
      method: 'POST',
      body: JSON.stringify({ currency_code: 'USD' }),
    });
    expect([200, 201]).toContain(again.status);
    const list = await authed(`/api/v1/rates/${MONTH}/currencies`, fd.cookie);
    const { currencies } = (await list.json()) as { currencies: string[] };
    expect(currencies.filter((c) => c === 'USD').length).toBe(1);
  });

  test('H44: PATCH currency edits spreads → 200; out-of-range → 422', async () => {
    await authed(`/api/v1/rates/${MONTH}`, fd.cookie);
    await authed(`/api/v1/rates/${MONTH}/currencies`, fd.cookie, {
      method: 'POST',
      body: JSON.stringify({ currency_code: 'USD' }),
    });
    const ok = await authed(`/api/v1/rates/${MONTH}/currencies/USD`, fd.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ rate: '74.5', nominal: 1, buy: '0.5', sell: '0.7' }),
    });
    expect(ok.status).toBe(200);
    const bad = await authed(`/api/v1/rates/${MONTH}/currencies/USD`, fd.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ buy: '101' }),
    });
    expect(bad.status).toBe(422);
  });
});

describe('POST /rates/:month/fetch-cbr (H45/H46/H47)', () => {
  test('H45: mocked feed → 200, rate+nominal updated only, spreads/work_days untouched', async () => {
    const get = await authed(`/api/v1/rates/${MONTH}`, fd.cookie);
    const { version } = (await get.json()) as { version: number };
    await authed(`/api/v1/rates/${MONTH}`, fd.cookie, {
      method: 'PATCH',
      headers: { 'If-Match': String(version) },
      body: JSON.stringify({ work_days: 19 }),
    });
    await authed(`/api/v1/rates/${MONTH}/currencies`, fd.cookie, {
      method: 'POST',
      body: JSON.stringify({ currency_code: 'USD' }),
    });
    await authed(`/api/v1/rates/${MONTH}/currencies/USD`, fd.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ rate: '70', nominal: 1, buy: '0.5', sell: '0.7' }),
    });

    const res = await authed(`/api/v1/rates/${MONTH}/fetch-cbr`, fd.cookie, { method: 'POST' });
    expect(res.status).toBe(200);

    const [parent] = await db.select().from(rates).where(eq(rates.month, MONTH_DATE));
    expect(parent.workDays).toBe(19);
    expect(parent.lastAutoFetch).not.toBeNull();
    const cur = await db.select().from(rateCurrencies).where(eq(rateCurrencies.ratesId, parent.id));
    const usd = cur.find((c) => c.currencyCode === 'USD')!;
    expect(usd.rate).toBe('80.500000');
    expect(usd.buy).toBe('0.5000');
    expect(usd.sell).toBe('0.7000');
  });

  test('H46: feed errors → 502, existing rows unchanged', async () => {
    const get = await authed(`/api/v1/rates/${MONTH}`, fd.cookie);
    const { version } = (await get.json()) as { version: number };
    await authed(`/api/v1/rates/${MONTH}`, fd.cookie, {
      method: 'PATCH',
      headers: { 'If-Match': String(version) },
      body: JSON.stringify({ work_days: 19 }),
    });
    await authed(`/api/v1/rates/${MONTH}/currencies`, fd.cookie, {
      method: 'POST',
      body: JSON.stringify({ currency_code: 'USD' }),
    });
    cbrImpl = async () => {
      throw new Error('network down');
    };
    const res = await authed(`/api/v1/rates/${MONTH}/fetch-cbr`, fd.cookie, { method: 'POST' });
    expect(res.status).toBe(502);
    const [parent] = await db.select().from(rates).where(eq(rates.month, MONTH_DATE));
    expect(parent.workDays).toBe(19); // unchanged
    expect(parent.lastAutoFetch).toBeNull(); // never set
  });

  test('H47: month normalization — one row per month', async () => {
    await authed(`/api/v1/rates/${MONTH}`, fd.cookie);
    await authed(`/api/v1/rates/${MONTH}`, fd.cookie); // second GET
    const all = await db.select().from(rates).where(eq(rates.month, MONTH_DATE));
    expect(all.length).toBe(1);
  });
});
