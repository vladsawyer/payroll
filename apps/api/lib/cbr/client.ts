/**
 * CBR client (payroll-e9r). ONE fetch+parse path shared by the manual trigger
 * (payroll-4r8 `fetchCbrForMonth`) and the daily cron.
 *
 *   fetchCbrDaily()        → GET https://www.cbr-xml-daily.ru/daily_json.js
 *   fetchCbrArchive(date)  → GET .../archive/YYYY/MM/DD/daily_json.js
 *
 * The feed's `Valute` object is keyed by CharCode, each
 * `{ID,NumCode,CharCode,Nominal,Name,Value,Previous}`. RUB is ABSENT (implicit
 * base) → consumers treat RUB as {rate:1, nominal:1}.
 *
 * `fetch` is injectable (default global fetch) so tests pass a stub and NEVER
 * hit live HTTP. A network error / non-2xx / malformed feed THROWS a typed
 * error so `withRetry` can catch and retry.
 */

const CBR_BASE = 'https://www.cbr-xml-daily.ru';

export type CbrValute = { nominal: number; value: number; name: string };

export type CbrFeed = {
  /** The feed's `Date` field (informational). */
  date: string;
  /** CharCode → parsed valute. RUB is never present (implicit base). */
  valutes: Map<string, CbrValute>;
};

/** Injectable fetch shape (matches global `fetch` for the URL-only call we make). */
export type FetchFn = (url: string) => Promise<Response>;

export class CbrFetchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CbrFetchError';
  }
}

type RawValute = { Nominal?: unknown; Value?: unknown; Name?: unknown };
type RawFeed = { Date?: unknown; Valute?: Record<string, RawValute> };

function parseFeed(raw: unknown): CbrFeed {
  const feed = raw as RawFeed;
  if (!feed || typeof feed !== 'object' || !feed.Valute || typeof feed.Valute !== 'object') {
    throw new CbrFetchError('CBR feed missing Valute object');
  }
  const valutes = new Map<string, CbrValute>();
  for (const [code, v] of Object.entries(feed.Valute)) {
    if (typeof v.Nominal !== 'number' || typeof v.Value !== 'number') {
      throw new CbrFetchError(`CBR feed malformed entry for ${code}`);
    }
    valutes.set(code, {
      nominal: v.Nominal,
      value: v.Value,
      name: typeof v.Name === 'string' ? v.Name : code,
    });
  }
  return { date: typeof feed.Date === 'string' ? feed.Date : '', valutes };
}

async function fetchAndParse(url: string, fetchFn: FetchFn): Promise<CbrFeed> {
  let res: Response;
  try {
    res = await fetchFn(url);
  } catch (err) {
    throw new CbrFetchError(
      `CBR fetch failed: ${err instanceof Error ? err.message : String(err)}`
    );
  }
  if (!res.ok) {
    throw new CbrFetchError(`CBR fetch returned HTTP ${res.status}`);
  }
  let json: unknown;
  try {
    json = await res.json();
  } catch (err) {
    throw new CbrFetchError(
      `CBR feed not JSON: ${err instanceof Error ? err.message : String(err)}`
    );
  }
  return parseFeed(json);
}

/** Current-day feed. */
export function fetchCbrDaily(fetchFn: FetchFn = fetch): Promise<CbrFeed> {
  return fetchAndParse(`${CBR_BASE}/daily_json.js`, fetchFn);
}

/** Archive feed for a specific `YYYY-MM-DD` date (month-close snapshot). */
export function fetchCbrArchive(date: string, fetchFn: FetchFn = fetch): Promise<CbrFeed> {
  const [y, m, d] = date.split('-');
  return fetchAndParse(`${CBR_BASE}/archive/${y}/${m}/${d}/daily_json.js`, fetchFn);
}

/**
 * Resolve a currency's `{rate, nominal}` from a parsed feed. RUB is the implicit
 * base → `{rate:1, nominal:1}` (the feed omits it). A currency absent from the
 * feed (and not RUB) → null (cannot price it).
 */
export function rateForCurrency(
  feed: CbrFeed,
  code: string
): { rate: number; nominal: number } | null {
  if (code === 'RUB') {
    return { rate: 1, nominal: 1 };
  }
  const v = feed.valutes.get(code);
  return v ? { rate: v.value, nominal: v.nominal } : null;
}
