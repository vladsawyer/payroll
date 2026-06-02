import type { RateType } from '@payrollinc/shared';

/**
 * Shared money/rate formatters for the v80 module (clients/projects/teams).
 * Money is a string decimal on the wire (G-19) — format for display only, never
 * parse back to a number for storage.
 */

/** '1200.5000' + 'USD' → '1 200,50 USD' (ru-RU grouping). Invalid input echoes raw. */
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

/** 'YYYY-MM-DD' → 'DD.MM.YYYY' for display. Falls back to the raw string. */
export function formatDate(date: string | null | undefined): string {
  if (!date) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : date;
}
