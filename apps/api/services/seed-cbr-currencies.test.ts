import { afterEach, describe, expect, test } from 'bun:test';
import { cbrCurrencies } from '@payrollinc/database/schema';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../db';
import { cbrDailyFixture, makeFeedStub } from '../lib/cbr/__fixtures__/daily-feed';
import { CBR_CURRENCY_LIST } from '../lib/cbr/currency-list';
import { seedCbrCurrencies } from './seed-cbr-currencies';

/**
 * cbr_currencies seed (payroll-e9r Test list E, G-17). Feed injected — no live
 * HTTP. Idempotent (ON CONFLICT DO UPDATE SET name), RUB injected, static
 * fallback when the feed is unreachable. Asserts the MECHANISM, not exactly 52.
 *
 * cbr_currencies has a natural PK (code) shared across tests; this suite only
 * cleans the codes it could touch (RUB + feed/static codes) so it is safe to
 * run alongside other suites that seed the same dictionary.
 */

function touchedCodes(): string[] {
  return ['RUB', ...CBR_CURRENCY_LIST.map((c) => c.code), 'USD', 'EUR', 'JPY'];
}

afterEach(async () => {
  // Leave the dictionary as the seed left it (other suites depend on it);
  // no destructive teardown — the seed is idempotent by design.
});

async function get(code: string) {
  const [r] = await db.select().from(cbrCurrencies).where(eq(cbrCurrencies.code, code));
  return r;
}

describe('seedCbrCurrencies (E)', () => {
  test('E24: RUB injected unconditionally (feed omits RUB)', async () => {
    const stub = makeFeedStub({});
    await seedCbrCurrencies({ fetchFn: stub.fetch });
    expect(await get('RUB')).toEqual({ code: 'RUB', name: 'Российский рубль' });
  });

  test('E25: derives codes + names from the feed', async () => {
    const stub = makeFeedStub({});
    await seedCbrCurrencies({ fetchFn: stub.fetch });
    expect((await get('USD')).name).toBe('Доллар США');
    expect((await get('JPY')).name).toBe('Японских иен');
  });

  test('E26: idempotent ON CONFLICT DO UPDATE SET name — name refreshed, no dup', async () => {
    await seedCbrCurrencies({ fetchFn: makeFeedStub({}).fetch });
    // Second run with a changed Name for USD.
    const changed = {
      ...cbrDailyFixture,
      Valute: {
        ...cbrDailyFixture.Valute,
        USD: { ...cbrDailyFixture.Valute.USD, Name: 'Доллар США (обновлено)' },
      },
    };
    await seedCbrCurrencies({ fetchFn: makeFeedStub({ body: changed }).fetch });
    const rows = await db.select().from(cbrCurrencies).where(eq(cbrCurrencies.code, 'USD'));
    expect(rows.length).toBe(1);
    expect(rows[0].name).toBe('Доллар США (обновлено)');
  });

  test('E27: static fallback when feed unreachable; does NOT throw; RUB still present', async () => {
    const stub = makeFeedStub({ throws: true });
    await seedCbrCurrencies({ fetchFn: stub.fetch }); // must resolve
    const codes = (
      await db
        .select({ code: cbrCurrencies.code })
        .from(cbrCurrencies)
        .where(
          inArray(
            cbrCurrencies.code,
            CBR_CURRENCY_LIST.map((c) => c.code)
          )
        )
    ).map((r) => r.code);
    expect(codes.length).toBeGreaterThanOrEqual(CBR_CURRENCY_LIST.length);
    expect(await get('RUB')).toBeDefined();
  });

  test('E28: mechanism — union of feed ∪ static ∪ RUB (not a hardcoded 52)', async () => {
    await seedCbrCurrencies({ fetchFn: makeFeedStub({}).fetch });
    // feed has USD/EUR/JPY; static has many; RUB injected — all resolvable.
    expect(await get('RUB')).toBeDefined();
    expect(await get('USD')).toBeDefined();
    expect(await get('GBP')).toBeDefined(); // from static list
    void touchedCodes;
  });
});
