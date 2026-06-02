import { type Decimal, formatMoney } from './money';

/**
 * ru-RU `Intl` DISPLAY formatters (backend-side, e.g. server-rendered FD payout
 * summary text in payroll-69n). DISPLAY ONLY — never used for arithmetic or DB
 * writes; those go through the exact-decimal `money.ts` strings. The web app has
 * its own copy (epic payroll-0tg); this is the server's.
 */

/**
 * Format a money Decimal as a ru-RU currency string
 * (`Intl.NumberFormat('ru-RU', { style: 'currency', currency })`).
 * Bridges the exact-decimal domain to a human display string by parsing the
 * canonical 4-dp `formatMoney` output — the only place a `number` is involved,
 * and only for presentation.
 */
export function formatMoneyRu(value: Decimal, currency: string): string {
  // formatMoney yields a plain fixed-4-dp string; Number() is safe here because
  // the result is for DISPLAY only (no further arithmetic / no DB write).
  const asNumber = Number(formatMoney(value));
  return new Intl.NumberFormat('ru-RU', { style: 'currency', currency }).format(asNumber);
}

/** Format a Date as ru-RU `dd.MM.yyyy` (`Intl.DateTimeFormat('ru-RU')`). DISPLAY ONLY. */
export function formatDateRu(date: Date): string {
  return new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}
