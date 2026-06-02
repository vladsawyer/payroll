import { afterAll, describe, expect, test } from 'bun:test';
import { hasDb, makeDb, sqlStateOf, uid, uniqueMonth } from './int-helpers';

const d = describe.if(hasDb);
const db = hasDb ? makeDb() : null;
afterAll(async () => {
  await db?.end();
});

async function seedRates(month: string): Promise<string> {
  const id = uid();
  await db!`INSERT INTO rates (id, month, work_days, created_at, updated_at)
            VALUES (${id}, ${month}, 20, now(), now())`;
  return id;
}

d('seed / rates / idempotency behavior (live Postgres)', () => {
  // 10 — INV-7 UNIQUE
  test('INV-7 UNIQUE(rates_id, currency_code)', async () => {
    const r = await seedRates(uniqueMonth());
    await db!`INSERT INTO rate_currencies (id, rates_id, currency_code, rate, nominal, buy, sell)
              VALUES (${uid()}, ${r}, 'USD', '90.0', 1, '0', '0')`;
    const dup = await sqlStateOf(
      () =>
        db!`INSERT INTO rate_currencies (id, rates_id, currency_code, rate, nominal, buy, sell)
            VALUES (${uid()}, ${r}, 'USD', '91.0', 1, '0', '0')`
    );
    expect(dup).toBe('23505');
    // same currency_code under a different rates row -> ok
    const r2 = await seedRates(uniqueMonth());
    await db!`INSERT INTO rate_currencies (id, rates_id, currency_code, rate, nominal, buy, sell)
              VALUES (${uid()}, ${r2}, 'USD', '90.0', 1, '0', '0')`;
    expect(true).toBe(true);
  });

  // 11 — rates.month UNIQUE
  test('rates.month UNIQUE', async () => {
    const m = uniqueMonth();
    await seedRates(m);
    const dup = await sqlStateOf(() => seedRates(m));
    expect(dup).toBe('23505');
  });

  // 12 — cascade rates -> rate_currencies
  test('rates -> rate_currencies cascade delete', async () => {
    const r = await seedRates(uniqueMonth());
    await db!`INSERT INTO rate_currencies (id, rates_id, currency_code, rate, nominal, buy, sell)
              VALUES (${uid()}, ${r}, 'EUR', '100.0', 1, '0', '0')`;
    await db!`DELETE FROM rates WHERE id=${r}`;
    const left = await db!`SELECT count(*)::int n FROM rate_currencies WHERE rates_id=${r}`;
    expect(left[0].n).toBe(0);
  });

  // 13 — idempotency_keys PK + defaults
  test('idempotency_keys PK + defaults', async () => {
    const key = `k-${uid()}`;
    await db!`INSERT INTO idempotency_keys (key, scope, request_hash)
              VALUES (${key}, 'sync_to_payments', 'abc')`;
    const dup = await sqlStateOf(
      () =>
        db!`INSERT INTO idempotency_keys (key, scope, request_hash)
            VALUES (${key}, 'sync_to_payments', 'def')`
    );
    expect(dup).toBe('23505');
    const row = await db!`SELECT status, created_at FROM idempotency_keys WHERE key=${key}`;
    expect(row[0].status).toBe('in_progress');
    expect(row[0].created_at).not.toBeNull();
  });

  // 14 — seed natural PK
  test('seed natural PK enforced', async () => {
    const m = uniqueMonth();
    await db!`INSERT INTO prod_calendar (month, work_days) VALUES (${m}, 20)
              ON CONFLICT (month) DO NOTHING`;
    const dup = await sqlStateOf(
      () => db!`INSERT INTO prod_calendar (month, work_days) VALUES (${m}, 21)`
    );
    expect(dup).toBe('23505');
  });

  // Tier-4 seed tables have zero audit columns at the DB level
  test('seed tables have no audit columns in DB', async () => {
    const rows = await db!`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema='public' AND table_name='prod_calendar'`;
    const cols = rows.map((r: { column_name: string }) => r.column_name).sort();
    expect(cols).toEqual(['month', 'work_days']);
  });
});
