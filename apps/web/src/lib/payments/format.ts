/**
 * Money / month formatters for the payments module (8uk/eg8/3xp). Money is a
 * string-decimal on the wire (INV-41) — format for display only, never parse
 * back for storage. ru-RU throughout.
 */

/** '1200.5000' + 'USD' → '1 200,50 USD'. Invalid input echoes raw. */
export function formatMoney(amount: string | null | undefined, currency: string): string {
  if (amount == null) return '—';
  const n = Number(amount);
  if (!Number.isFinite(n)) return `${amount} ${currency}`;
  const formatted = new Intl.NumberFormat('ru-RU', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(n);
  return `${formatted} ${currency}`;
}

/** A bare amount without a currency suffix (for two-column breakdowns). */
export function formatAmount(amount: string | null | undefined): string {
  if (amount == null) return '—';
  const n = Number(amount);
  if (!Number.isFinite(n)) return String(amount);
  return new Intl.NumberFormat('ru-RU', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(n);
}

/** 'YYYY-MM' | 'YYYY-MM-DD' → 'Июль 2026' (capitalised ru-RU). */
export function formatMonthRu(month: string | null | undefined): string {
  if (!month) return '—';
  const m = /^(\d{4})-(\d{2})/.exec(month);
  if (!m) return month;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1));
  const s = new Intl.DateTimeFormat('ru-RU', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** 'YYYY-MM-DD' | 'YYYY-MM' → 'YYYY-MM' month key. */
export function toMonthKey(month: string): string {
  return month.slice(0, 7);
}

/** The current calendar month as 'YYYY-MM'. */
export function currentMonthKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Shift a 'YYYY-MM' key by `delta` months. */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** The last `count` months ending at `endMonth` (inclusive), most-recent first. */
export function recentMonths(endMonth: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => shiftMonth(endMonth, -i));
}

/** The next `count` months starting at `startMonth` (inclusive). */
export function futureMonths(startMonth: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => shiftMonth(startMonth, i));
}
