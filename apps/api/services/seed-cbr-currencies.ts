import { cbrCurrencies } from '@payrollinc/database/schema';
import { db } from '../db';
import { type FetchFn, fetchCbrDaily } from '../lib/cbr/client';
import { CBR_CURRENCY_LIST, type CbrCurrencyEntry, RUB_ENTRY } from '../lib/cbr/currency-list';
import { logError } from '../lib/log-error';

/**
 * Idempotent cbr_currencies dictionary seed (payroll-e9r / G-17).
 *
 *   (a) ALWAYS upsert RUB (the feed omits the implicit base).
 *   (b) try the LIVE feed → upsert every `Valute.*` code with its ru `Name`.
 *   (c) on feed failure → upsert the committed STATIC fallback list.
 *
 * Every upsert is `ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name`, so the
 * seed is re-runnable (the daily cron re-touches names) and never duplicates.
 * Offline-safe: a feed failure is logged, NOT thrown, so a fresh DB / migration
 * still gets a populated dictionary. `fetch` is injectable so tests never hit
 * the network. "52" is a soft target — the mechanism (union of feed ∪ static ∪
 * RUB) is what matters.
 *
 * NOTE on placement: the seed lives in `apps/api` (not `packages/database`)
 * because it consumes the CBR client; `database` must NOT depend on `api`
 * (dependency direction). Runnable as a `bun run` script via the package's
 * `seed:cbr` entry.
 */

export type SeedCbrOptions = {
  /** Injectable feed fetch (tests pass a stub). */
  fetchFn?: FetchFn;
};

async function upsert(entries: Iterable<CbrCurrencyEntry>): Promise<void> {
  for (const e of entries) {
    await db
      .insert(cbrCurrencies)
      .values({ code: e.code, name: e.name })
      .onConflictDoUpdate({ target: cbrCurrencies.code, set: { name: e.name } });
  }
}

export async function seedCbrCurrencies(opts: SeedCbrOptions = {}): Promise<void> {
  // (a) RUB always.
  await upsert([RUB_ENTRY]);

  // (b) live feed → derive codes + names.
  try {
    const feed = await fetchCbrDaily(opts.fetchFn ?? fetch);
    const entries: CbrCurrencyEntry[] = [];
    for (const [code, v] of feed.valutes) {
      entries.push({ code, name: v.name });
    }
    await upsert(entries);
    return;
  } catch (err) {
    // (c) offline fallback — log, never throw.
    logError(err, { job: 'seed-cbr-currencies', step: 'live-feed-fallback' });
    await upsert(CBR_CURRENCY_LIST);
  }
}

// `bun run apps/api/services/seed-cbr-currencies.ts` (or via the package script).
if (import.meta.main) {
  await seedCbrCurrencies();
  console.log('cbr_currencies seeded');
  process.exit(0);
}
