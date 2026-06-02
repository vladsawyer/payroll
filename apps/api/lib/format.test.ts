import { describe, expect, it } from 'bun:test';
import { formatDateRu, formatMoneyRu } from './format';
import { parseMoney } from './money';

describe('H. ru-RU display formatters (DISPLAY ONLY)', () => {
  it('34. formatMoneyRu produces an Intl ru-RU currency string with the digits and ₽', () => {
    const out = formatMoneyRu(parseMoney('80000'), 'RUB');
    // Tolerate NBSP grouping; assert digits + currency symbol present.
    const digits = out.replace(/[^0-9]/g, '');
    expect(digits).toContain('80000');
    expect(out).toContain('₽');
  });

  it('35. formatDateRu → dd.MM.yyyy', () => {
    expect(formatDateRu(new Date('2026-06-02T00:00:00Z'))).toBe('02.06.2026');
  });
});
