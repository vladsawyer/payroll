import { randomUUID } from 'node:crypto';
import { lastWorkDays, notifications, rateCurrencies, rates } from '@payrollinc/database/schema';
import { eq } from 'drizzle-orm';
import { db } from '../../db';
import { type CbrFeed, type FetchFn, fetchCbrArchive, fetchCbrDaily } from '../../lib/cbr/client';
import { logError as defaultLogError } from '../../lib/log-error';
import { withRetry } from '../../lib/retry';
import { applyCbrRates } from '../../services/rates';

/**
 * Daily/archival CBR cron job (payroll-e9r / UR-30, G-20).
 *
 * Date decision: if today (Moscow calendar) === `last_work_days[currentMonth]`,
 * fetch the ARCHIVE feed for that date (month-close snapshot); else the
 * CURRENT-day feed. Missing `last_work_days` → degrade to daily, never crash.
 *
 * For every month that has a `rates` row with active `rate_currencies`, delegate
 * to the SHARED `applyCbrRates` writer (identical to the manual trigger) — so
 * only `rate`+`nominal` change (RUB stays 1/1) and `last_auto_fetch` is set;
 * buy/sell/work_days/prod_calendar are never touched.
 *
 * The fetch is wrapped in `withRetry` (3x, 1s/5s). On exhaustion: `logError`,
 * insert ONE `notifications` row (`cbr_fetch_failed`, for_role 'fd') — the
 * notification row is the durable queue the email worker drains (G-16). The job
 * SWALLOWS the final error so the scheduler can re-arm. Feed/clock/sleep are
 * injectable so tests never hit the network or wait.
 */

const CBR_FAIL_MESSAGE = 'Не удалось загрузить курсы ЦБ — загрузите вручную';

export type FetchCbrJobOptions = {
  /** Frozen clock (defaults to wall now). Drives the archival-day decision + last_auto_fetch. */
  now?: Date;
  /** Injectable current-day fetch (tests pass a stub). */
  fetchFn?: FetchFn;
  /** Injectable archive fetch (tests pass a stub). */
  fetchArchiveFn?: FetchFn;
  /** Injectable backoff sleep (tests pass a no-op). */
  sleep?: (ms: number) => Promise<void>;
  /** Injectable error sink (tests capture). */
  logError?: (err: unknown, context?: Record<string, unknown>) => void;
};

/** 'YYYY-MM-DD' for a Date's Moscow calendar day. */
function moscowDate(at: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Moscow',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

/** First-of-month 'YYYY-MM-DD' for a Date's Moscow calendar month. */
function moscowMonthFirst(at: Date): string {
  return `${moscowDate(at).slice(0, 7)}-01`;
}

/** Distinct month dates that have ≥1 active rate_currencies row. */
async function activeMonths(): Promise<string[]> {
  const rows = await db
    .selectDistinct({ month: rates.month })
    .from(rates)
    .innerJoin(rateCurrencies, eq(rateCurrencies.ratesId, rates.id));
  return rows.map((r) => r.month);
}

export async function runFetchCbrJob(opts: FetchCbrJobOptions = {}): Promise<void> {
  const now = opts.now ?? new Date();
  const fetchDaily = opts.fetchFn ?? fetch;
  const fetchArchive = opts.fetchArchiveFn ?? opts.fetchFn ?? fetch;
  const sleep = opts.sleep;
  const logError = opts.logError ?? defaultLogError;

  const today = moscowDate(now);
  const currentMonthFirst = moscowMonthFirst(now);

  // Archival-day decision (degrade to daily if no last_work_days row).
  let useArchive = false;
  const [lwd] = await db
    .select()
    .from(lastWorkDays)
    .where(eq(lastWorkDays.month, currentMonthFirst));
  if (lwd && lwd.lastWorkDay === today) {
    useArchive = true;
  }

  // Fetch (with retry). On exhaustion → notification + logError, swallow.
  let feed: CbrFeed;
  try {
    feed = await withRetry(
      () => (useArchive ? fetchCbrArchive(today, fetchArchive) : fetchCbrDaily(fetchDaily)),
      sleep ? { sleep } : {}
    );
  } catch (err) {
    logError(err, { job: 'fetch-cbr', useArchive, today });
    await db.insert(notifications).values({
      id: randomUUID(),
      type: 'cbr_fetch_failed',
      message: CBR_FAIL_MESSAGE,
      forRole: 'fd',
      emailStatus: 'none',
    });
    return; // swallow — the scheduler re-arms for tomorrow.
  }

  // Apply to every active month via the shared writer (G-20).
  const months = await activeMonths();
  for (const month of months) {
    await applyCbrRates(month, feed, now);
  }
}

/** Exported for symmetry / future targeted invalidation. */
export const cbrFailureMessage = CBR_FAIL_MESSAGE;
