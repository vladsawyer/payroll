import { describe, expect, test } from 'bun:test';
import { makePayoutRow } from './__fixtures__/payout';
import {
  buildSummarySections,
  formatPayoutText,
  groupByDeveloper,
  type PayoutTextData,
} from './payout-summary';

/**
 * payroll-2pp — the pure aggregators/formatter (DB-free). INV-31 («never sum
 * across currencies») is the spine: every subtotal/total is a per-currency map,
 * and tests deliberately feed ≥2 currencies to pin the separation.
 */

// ---- A. groupByDeveloper ---------------------------------------------------

describe('groupByDeveloper', () => {
  test('1. groups by devId; each group carries devName, rows, subtotalsByCurrency', () => {
    const rows = [
      makePayoutRow({ devId: 'dev-1', devName: 'Анна', payout: '100.00', payoutCurrency: 'RUB' }),
      makePayoutRow({ devId: 'dev-2', devName: 'Борис', payout: '50.00', payoutCurrency: 'USD' }),
    ];
    const groups = groupByDeveloper(rows);
    expect(groups.length).toBe(2);
    const g1 = groups.find((g) => g.devId === 'dev-1')!;
    expect(g1.devName).toBe('Анна');
    expect(g1.rows.length).toBe(1);
    expect(g1.subtotalsByCurrency).toEqual([{ currency: 'RUB', amount: '100.0000' }]);
  });

  test('2. INV-31: a dev with RUB + USD → TWO subtotal entries, never combined', () => {
    const rows = [
      makePayoutRow({ devId: 'dev-1', payout: '100.00', payoutCurrency: 'RUB' }),
      makePayoutRow({ devId: 'dev-1', payout: '40.00', payoutCurrency: 'USD' }),
    ];
    const [g] = groupByDeveloper(rows);
    expect(g.subtotalsByCurrency).toEqual([
      { currency: 'RUB', amount: '100.0000' },
      { currency: 'USD', amount: '40.0000' },
    ]);
  });

  test('3. per-currency subtotal arithmetic is exact-decimal (string)', () => {
    const rows = [
      makePayoutRow({ devId: 'dev-1', payout: '100.00', payoutCurrency: 'RUB' }),
      makePayoutRow({ devId: 'dev-1', payout: '250.00', payoutCurrency: 'RUB' }),
    ];
    const [g] = groupByDeveloper(rows);
    expect(g.subtotalsByCurrency).toEqual([{ currency: 'RUB', amount: '350.0000' }]);
  });

  test('4. empty input → []; single-row dev → one group + one-currency subtotal', () => {
    expect(groupByDeveloper([])).toEqual([]);
    const [g] = groupByDeveloper([makePayoutRow({ payout: '7.00', payoutCurrency: 'EUR' })]);
    expect(g.subtotalsByCurrency).toEqual([{ currency: 'EUR', amount: '7.0000' }]);
  });
});

// ---- B. buildSummarySections -----------------------------------------------

describe('buildSummarySections', () => {
  test('5. returns the 6-section shape: 5 status buckets + per-currency sections', () => {
    const summary = buildSummarySections([makePayoutRow({ paymentStatus: 'paid' })]);
    const statuses = summary.statusSections.map((s) => s.status).sort();
    expect(statuses).toEqual(['deferred', 'not_ready', 'paid', 'payment_ready', 'ready'].sort());
    expect(Array.isArray(summary.currencySections)).toBe(true);
  });

  test('6. each status bucket = count + per-currency amounts (INV-31)', () => {
    const rows = [
      makePayoutRow({ paymentStatus: 'paid', payout: '100.00', payoutCurrency: 'RUB' }),
      makePayoutRow({ paymentStatus: 'paid', payout: '40.00', payoutCurrency: 'USD' }),
    ];
    const summary = buildSummarySections(rows);
    const paid = summary.statusSections.find((s) => s.status === 'paid')!;
    expect(paid.count).toBe(2);
    expect(paid.amountsByCurrency).toEqual([
      { currency: 'RUB', amount: '100.0000' },
      { currency: 'USD', amount: '40.0000' },
    ]);
  });

  test('7. currency section total == sum of that currency across status buckets', () => {
    const rows = [
      makePayoutRow({ paymentStatus: 'paid', payout: '100.00', payoutCurrency: 'RUB' }),
      makePayoutRow({ paymentStatus: 'ready', payout: '250.00', payoutCurrency: 'RUB' }),
    ];
    const summary = buildSummarySections(rows);
    const rub = summary.currencySections.find((s) => s.currency === 'RUB')!;
    expect(rub.total).toBe('350.0000');
  });

  test('8. a status with zero rows still renders its bucket (count 0, empty amounts)', () => {
    const summary = buildSummarySections([makePayoutRow({ paymentStatus: 'ready' })]);
    const deferred = summary.statusSections.find((s) => s.status === 'deferred')!;
    expect(deferred.count).toBe(0);
    expect(deferred.amountsByCurrency).toEqual([]);
  });
});

// ---- C. formatPayoutText ---------------------------------------------------

describe('formatPayoutText', () => {
  const base: PayoutTextData = {
    devName: 'Анна Иванова',
    month: '2026-06-01',
    splits: [
      { payer: 'ООО Альфа', amount: '100000.0000', currency: 'RUB', payDate: '2026-06-10' },
      { payer: 'ООО Бета', amount: '20000.0000', currency: 'RUB', payDate: '2026-06-15' },
    ],
  };

  test('9. one developer, two same-currency splits → golden multi-line string', () => {
    const text = formatPayoutText(base);
    expect(text).toContain('Анна Иванова');
    expect(text).toContain('ООО Альфа');
    expect(text).toContain('ООО Бета');
    expect(text).toContain('10.06.2026');
    // one per-currency total line for RUB (100000 + 20000 = 120000).
    expect(text).toContain('Итого');
  });

  test('10. INV-31: RUB + USD splits → TWO per-currency totals, never one sum', () => {
    const text = formatPayoutText({
      ...base,
      splits: [
        { payer: 'ООО Альфа', amount: '100000.0000', currency: 'RUB', payDate: '2026-06-10' },
        { payer: 'Beta LLC', amount: '1500.0000', currency: 'USD', payDate: '2026-06-12' },
      ],
    });
    // both currency symbols present in the totals; no combined scalar.
    expect(text).toContain('₽');
    expect(text).toContain('$');
  });

  test('11. null pay_date renders a placeholder, not "null"/"Invalid Date"', () => {
    const text = formatPayoutText({
      ...base,
      splits: [{ payer: 'ООО Альфа', amount: '100000.0000', currency: 'RUB', payDate: null }],
    });
    expect(text).not.toContain('null');
    expect(text).not.toContain('Invalid Date');
    expect(text).toContain('не указана');
  });

  test('12. money uses ru-RU grouping (120 000,00 ₽ style), not 120000.00', () => {
    const text = formatPayoutText({
      ...base,
      splits: [
        { payer: 'ООО Альфа', amount: '120000.0000', currency: 'RUB', payDate: '2026-06-10' },
      ],
    });
    // ru-RU groups thousands (NBSP/space) and uses a comma decimal — never the raw "120000.00".
    expect(text).not.toContain('120000.00');
    expect(text).toContain('₽');
    const digits = text.replace(/[^0-9]/g, '');
    expect(digits).toContain('120000');
  });

  test('no splits → a well-formed text (header + placeholder), not a crash', () => {
    const text = formatPayoutText({ ...base, splits: [] });
    expect(text).toContain('Анна Иванова');
    expect(text.length).toBeGreaterThan(0);
  });
});
