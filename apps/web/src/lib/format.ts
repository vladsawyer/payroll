import type { RateType } from '@payrollinc/shared';

/**
 * ru-RU presentation contract (payroll-7mk). The single source of truth for how
 * money, amounts, counts, dates, datetimes and month labels appear to the
 * Russian-only user. PRESENTATION ONLY — never re-rounds business values (that
 * is backend payroll-0zq) and never parses display strings back for storage.
 *
 * Conventions:
 *  - Locale is hard-coded `ru-RU` (BRD non-goal: i18n infrastructure).
 *  - Money/amount arrive from the API as string decimals (numeric(20,4)
 *    serialized as strings, G-19) — helpers accept `string | number`, `Number()`
 *    them and guard `NaN`. Beyond ~15 significant digits `Number()` loses
 *    precision; acceptable for human-readable payroll ranges.
 *  - Missing-data policy: null / undefined / empty / unparseable → the single
 *    placeholder `MISSING` ('—', em dash U+2014) across ALL helpers. Zero renders
 *    normally and is distinct from missing.
 *  - `Intl.*Format` instances are cached at module scope (constructing them
 *    per-call is expensive).
 */

/** The one missing-data placeholder shared by every helper (em dash U+2014). */
const MISSING = '—';

type MoneyInput = string | number | null | undefined;
type DateInput = Date | string | null | undefined;

// --- cached Intl formatters --------------------------------------------------

/** Currency formatters keyed by currency code (one construction per currency). */
const currencyFormatters = new Map<string, Intl.NumberFormat>();

function currencyFormatter(currency: string): Intl.NumberFormat {
  let fmt = currencyFormatters.get(currency);
  if (!fmt) {
    fmt = new Intl.NumberFormat('ru-RU', {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    currencyFormatters.set(currency, fmt);
  }
  return fmt;
}

/** Grouped plain-number formatter for amounts (2 fraction digits, no symbol). */
const amountFormatter = new Intl.NumberFormat('ru-RU', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Counts / hours: no forced decimals, up to 2 fraction digits (step 0.5). */
const numberFormatter = new Intl.NumberFormat('ru-RU', {
  maximumFractionDigits: 2,
});

const dateFormatter = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: 'UTC',
});

const dateTimeFormatter = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'UTC',
});

/**
 * Month-only formatter — ru-RU long month name without the «… г.» year suffix
 * that the combined month+year format appends in some ICU versions. The year is
 * composed separately so the label is exactly «Июнь 2026».
 */
const monthNameFormatter = new Intl.DateTimeFormat('ru-RU', {
  month: 'long',
  timeZone: 'UTC',
});

// --- numeric parsing helper --------------------------------------------------

/** Parse a money/amount input to a finite number, or null when missing/invalid. */
function toFiniteNumber(value: MoneyInput): number | null {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

// --- date parsing helper -----------------------------------------------------

/**
 * Coerce a `Date | string` input to a valid `Date`, or null when missing/invalid.
 * Date-only `YYYY-MM-DD` strings are pinned to UTC midnight so `formatDate`
 * renders the calendar date as-given regardless of the runner's timezone.
 */
function toValidDate(value: DateInput): Date | null {
  if (value == null || value === '') return null;
  let d: Date;
  if (value instanceof Date) {
    d = value;
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    d = new Date(`${value}T00:00:00Z`);
  } else {
    d = new Date(value);
  }
  return Number.isNaN(d.getTime()) ? null : d;
}

// --- public helpers ----------------------------------------------------------

/**
 * Money for display. `'1234.5'` / `1234.5` → `1 234,50 ₽` (NBSP grouping, comma
 * decimal, 2 fraction digits, symbol after value). USD/EUR swap the symbol only.
 * null/undefined/empty/NaN → `'—'`.
 */
export function formatMoney(value: MoneyInput, currency = 'RUB'): string {
  const n = toFiniteNumber(value);
  if (n === null) return MISSING;
  return currencyFormatter(currency).format(n);
}

/**
 * A grouped amount with NO currency symbol, for table cells where the currency
 * column is separate. `'1234.5'` → `1 234,50`. null/invalid → `'—'`.
 */
export function formatAmount(value: MoneyInput): string {
  const n = toFiniteNumber(value);
  if (n === null) return MISSING;
  return amountFormatter.format(n);
}

/**
 * Counts and hours. `12` → `12`, `7,5` → `7,5` (up to 2 fraction digits, no
 * trailing zeros forced). Pass `opts` to override fraction digits when needed.
 * null/NaN → `'—'`; zero renders as `0`.
 */
export function formatNumber(
  value: number | string | null | undefined,
  opts?: Intl.NumberFormatOptions
): string {
  const n = toFiniteNumber(value);
  if (n === null) return MISSING;
  if (opts) return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2, ...opts }).format(n);
  return numberFormatter.format(n);
}

/**
 * Date → `dd.MM.yyyy` (zero-padded). Accepts `Date | ISO string | timestamptz`;
 * full datetimes render the date portion only. null/invalid → `'—'` (never
 * `Invalid Date`).
 */
export function formatDate(value: DateInput): string {
  const d = toValidDate(value);
  if (d === null) return MISSING;
  return dateFormatter.format(d);
}

/**
 * Date + 24-hour `HH:mm` for notifications / audit timestamps →
 * `01.06.2026, 14:30`. null/invalid → `'—'`.
 */
export function formatDateTime(value: DateInput): string {
  const d = toValidDate(value);
  if (d === null) return MISSING;
  return dateTimeFormatter.format(d);
}

/**
 * Month key `'YYYY-MM'` → capitalized Russian month + year, e.g. `Июнь 2026`
 * (Intl returns lowercase «июнь» — the first letter is upper-cased). The key is
 * 1-indexed. null/malformed → `'—'`.
 */
export function formatMonthLabel(ym: string | null | undefined): string {
  const d = parseMonthKey(ym);
  if (d === null) return MISSING;
  const month = monthNameFormatter.format(d);
  const capitalized = month.charAt(0).toUpperCase() + month.slice(1);
  return `${capitalized} ${d.getUTCFullYear()}`;
}

/**
 * Parse a `'YYYY-MM'` month key to a UTC `Date` at the first of the month, or
 * null when the key is malformed / the month is out of range.
 */
export function parseMonthKey(ym: string | null | undefined): Date | null {
  if (!ym) return null;
  const m = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12) return null;
  return new Date(Date.UTC(year, month - 1, 1));
}

/** Format a `Date` back to its `'YYYY-MM'` month key (UTC). */
export function formatMonthKey(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

// --- rate helpers (v80 module — retained for existing consumers) --------------

/**
 * '1200.5000' + 'USD' → '1 200,50 USD' (ru-RU grouping). Invalid input echoes
 * raw. Used by the clients/projects/teams rate displays.
 */
export function formatRate(rate: string, currency: string): string {
  const n = Number(rate);
  if (!Number.isFinite(n)) return `${rate} ${currency}`;
  const formatted = new Intl.NumberFormat('ru-RU', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(n);
  return `${formatted} ${currency}`;
}

const RATE_TYPE_LABELS: Record<RateType, string> = {
  daily: 'в день',
  hourly: 'в час',
  monthly: 'в месяц',
};

export function formatRateType(t: RateType): string {
  return RATE_TYPE_LABELS[t] ?? t;
}
