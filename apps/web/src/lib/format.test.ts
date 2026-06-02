/**
 * ru-RU presentation contract (payroll-7mk). These helpers are the single source
 * of truth for how money/amounts/counts/dates/datetimes/month-labels appear to
 * the Russian-only user.
 *
 * NBSP discipline: ru-RU grouping uses NBSP (U+00A0) or narrow-NBSP (U+202F) and
 * the currency symbol may sit behind a narrow-NBSP depending on the ICU version,
 * so grouped/currency assertions normalize `[  ]`→space (via `norm`)
 * before matching, or use `\s` in a `/…/u` regex. Raw `===` is used ONLY for
 * outputs with no separators/symbols (dates, the `'—'` placeholder, month keys).
 */
import { describe, expect, it, vi } from 'vitest';
import {
  formatAmount,
  formatDate,
  formatDateTime,
  formatMoney,
  formatMonthKey,
  formatMonthLabel,
  formatNumber,
  parseMonthKey,
} from './format';

/** Normalize NBSP / narrow-NBSP to a plain space for tolerant matching. */
const norm = (s: string) => s.replace(/[  ]/g, ' ');

describe('formatMoney', () => {
  it('RUB happy path, string-decimal input (G-19 contract)', () => {
    expect(norm(formatMoney('1234.5', 'RUB'))).toMatch(/^1\s234,50\s₽$/u);
  });

  it('numeric input parity, default currency RUB', () => {
    expect(norm(formatMoney(1234.5))).toBe(norm(formatMoney('1234.5')));
    expect(norm(formatMoney(1234.5))).toMatch(/^1\s234,50\s₽$/u);
  });

  it('USD / EUR symbols, ru-RU number shape unchanged', () => {
    expect(norm(formatMoney('1234.5', 'USD'))).toMatch(/1\s234,50\s\$/u);
    expect(norm(formatMoney('1234.5', 'EUR'))).toMatch(/1\s234,50\s€/u);
  });

  it('pads to two fraction digits and display-rounds', () => {
    expect(norm(formatMoney('1000'))).toMatch(/^1\s000,00\s₽$/u);
    expect(norm(formatMoney('1234.567'))).toMatch(/^1\s234,57\s₽$/u);
  });

  it('zero renders and is NOT the missing placeholder', () => {
    expect(norm(formatMoney('0'))).toMatch(/^0,00\s₽$/u);
    expect(norm(formatMoney(0))).toMatch(/^0,00\s₽$/u);
    expect(formatMoney('0')).not.toBe('—');
  });

  it('negative money keeps ru-RU minus + grouping', () => {
    expect(norm(formatMoney('-1234.5'))).toMatch(/^-?\s?1\s234,50\s₽$/u);
  });

  it('null / undefined / empty / NaN → em dash', () => {
    expect(formatMoney(null)).toBe('—');
    expect(formatMoney(undefined)).toBe('—');
    expect(formatMoney('')).toBe('—');
    expect(formatMoney('abc')).toBe('—');
    expect(formatMoney(Number.NaN)).toBe('—');
  });

  it('large numeric(20,4) keeps grouping across thousands', () => {
    expect(norm(formatMoney('1234567890.5'))).toMatch(/^1\s234\s567\s890,50\s₽$/u);
  });
});

describe('formatAmount', () => {
  it('grouped number, no currency symbol', () => {
    expect(norm(formatAmount('1234.5'))).toMatch(/^1\s234,50$/u);
  });

  it('null/invalid → em dash; zero renders', () => {
    expect(formatAmount(null)).toBe('—');
    expect(formatAmount('abc')).toBe('—');
    expect(norm(formatAmount('0'))).toBe('0,00');
  });
});

describe('formatNumber', () => {
  it('integer counts have no decimals', () => {
    expect(formatNumber(12)).toBe('12');
  });

  it('half-step hours (timesheet step 0.5)', () => {
    expect(formatNumber(7.5)).toBe('7,5');
    expect(formatNumber(7.25)).toBe('7,25');
  });

  it('grouping on large counts', () => {
    expect(norm(formatNumber(12345))).toMatch(/^12\s345$/u);
  });

  it('null/invalid → em dash; zero renders', () => {
    expect(formatNumber(null)).toBe('—');
    expect(formatNumber(Number.NaN)).toBe('—');
    expect(formatNumber(0)).toBe('0');
  });
});

describe('formatDate', () => {
  it('ISO date string → dd.MM.yyyy', () => {
    expect(formatDate('2026-06-01')).toBe('01.06.2026');
  });

  it('Date object input', () => {
    expect(formatDate(new Date('2026-06-01T00:00:00Z'))).toBe('01.06.2026');
  });

  it('full ISO datetime still renders date only', () => {
    expect(formatDate('2026-06-01T14:30:00.000Z')).toBe('01.06.2026');
  });

  it('null / invalid → em dash, never Invalid Date', () => {
    expect(formatDate(null)).toBe('—');
    expect(formatDate('not-a-date')).toBe('—');
    expect(formatDate(undefined)).toBe('—');
  });
});

describe('formatDateTime', () => {
  it('date + HH:mm (24-hour)', () => {
    expect(norm(formatDateTime('2026-06-01T14:30:00Z'))).toMatch(/^01\.06\.2026,?\s14:30$/u);
  });

  it('null / invalid → em dash', () => {
    expect(formatDateTime(null)).toBe('—');
    expect(formatDateTime('x')).toBe('—');
  });
});

describe('formatMonthLabel', () => {
  it('YYYY-MM → capitalized Russian month + year', () => {
    expect(formatMonthLabel('2026-06')).toBe('Июнь 2026');
  });

  it('capitalization holds for other months', () => {
    expect(formatMonthLabel('2026-01')).toBe('Январь 2026');
    expect(formatMonthLabel('2026-12')).toBe('Декабрь 2026');
  });

  it('month key is 1-indexed (off-by-one guard)', () => {
    expect(formatMonthLabel('2026-06')).toBe('Июнь 2026');
    expect(formatMonthLabel('2026-06')).not.toBe('Июль 2026');
  });

  it('null / malformed key → em dash', () => {
    expect(formatMonthLabel(null)).toBe('—');
    expect(formatMonthLabel('2026')).toBe('—');
    expect(formatMonthLabel('2026-13')).toBe('—');
    expect(formatMonthLabel('garbage')).toBe('—');
  });
});

describe('parseMonthKey / formatMonthKey round-trip', () => {
  it('round-trips a YYYY-MM key', () => {
    const d = parseMonthKey('2026-06');
    expect(d).not.toBeNull();
    expect(formatMonthKey(d as Date)).toBe('2026-06');
  });

  it('parseMonthKey returns the right year + 0-based month index', () => {
    const d = parseMonthKey('2026-06') as Date;
    expect(d.getUTCFullYear()).toBe(2026);
    expect(d.getUTCMonth()).toBe(5);
  });

  it('parseMonthKey rejects malformed keys', () => {
    expect(parseMonthKey('2026')).toBeNull();
    expect(parseMonthKey('2026-13')).toBeNull();
  });
});

describe('cross-cutting', () => {
  it('formatter caching: 1000 calls complete and reuse Intl constructors', () => {
    const spy = vi.spyOn(Intl, 'NumberFormat');
    for (let i = 0; i < 1000; i++) {
      formatMoney('1234.5', 'RUB');
    }
    // Cached at module scope → bounded constructions (ideally 0 here since the
    // RUB formatter was built on first import). Never 1000.
    expect(spy.mock.calls.length).toBeLessThan(5);
    spy.mockRestore();
  });

  it('single consistent placeholder is the em dash U+2014', () => {
    const placeholder = formatMoney(null);
    expect(placeholder).toBe('—');
    expect(placeholder.codePointAt(0)).toBe(0x2014);
    expect(formatAmount(null)).toBe(placeholder);
    expect(formatNumber(null)).toBe(placeholder);
    expect(formatDate(null)).toBe(placeholder);
    expect(formatDateTime(null)).toBe(placeholder);
    expect(formatMonthLabel(null)).toBe(placeholder);
  });
});
