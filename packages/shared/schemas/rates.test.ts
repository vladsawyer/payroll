import { describe, expect, test } from 'bun:test';
import {
  activateCurrencySchema,
  monthParamSchema,
  rateCurrencyUpdateSchema,
  ratesPatchSchema,
} from './rates';

/**
 * Zod contract for the rates feature (payroll-4r8 Test list A). Money/FX/spread
 * are string decimals (INV-41); the month param is a calendar-valid 'YYYY-MM'.
 */

describe('monthParamSchema (A1)', () => {
  test("accepts '2026-06'", () => {
    expect(monthParamSchema.safeParse('2026-06').success).toBe(true);
  });
  test("rejects '2026-6', '2026-13', '2026-06-01'", () => {
    expect(monthParamSchema.safeParse('2026-6').success).toBe(false);
    expect(monthParamSchema.safeParse('2026-13').success).toBe(false);
    expect(monthParamSchema.safeParse('2026-00').success).toBe(false);
    expect(monthParamSchema.safeParse('2026-06-01').success).toBe(false);
  });
});

describe('rateCurrencyUpdateSchema (A2)', () => {
  test('accepts string-decimal rate/nominal/buy/sell', () => {
    const r = rateCurrencyUpdateSchema.safeParse({
      rate: '74.500000',
      nominal: 1,
      buy: '0.5',
      sell: '0.5',
    });
    expect(r.success).toBe(true);
  });
  test('rejects non-decimal rate, negative nominal, spreads outside [0,100]', () => {
    expect(rateCurrencyUpdateSchema.safeParse({ rate: 'abc' }).success).toBe(false);
    expect(rateCurrencyUpdateSchema.safeParse({ nominal: -1 }).success).toBe(false);
    expect(rateCurrencyUpdateSchema.safeParse({ buy: '100.1' }).success).toBe(false);
    expect(rateCurrencyUpdateSchema.safeParse({ sell: '-0.1' }).success).toBe(false);
  });
  test('is a partial — all keys optional (FD may patch a single field)', () => {
    expect(rateCurrencyUpdateSchema.safeParse({ rate: '80' }).success).toBe(true);
    expect(rateCurrencyUpdateSchema.safeParse({}).success).toBe(true);
  });
});

describe('activateCurrencySchema (A3)', () => {
  test("accepts {currency_code:'USD'}", () => {
    expect(activateCurrencySchema.safeParse({ currency_code: 'USD' }).success).toBe(true);
  });
  test('rejects 2/4-char and non-uppercase codes', () => {
    expect(activateCurrencySchema.safeParse({ currency_code: 'US' }).success).toBe(false);
    expect(activateCurrencySchema.safeParse({ currency_code: 'USDD' }).success).toBe(false);
    expect(activateCurrencySchema.safeParse({ currency_code: 'usd' }).success).toBe(false);
  });
});

describe('ratesPatchSchema (A4)', () => {
  test('accepts {work_days: 19}', () => {
    expect(ratesPatchSchema.safeParse({ work_days: 19 }).success).toBe(true);
  });
  test('rejects negative / non-integer / >31', () => {
    expect(ratesPatchSchema.safeParse({ work_days: -1 }).success).toBe(false);
    expect(ratesPatchSchema.safeParse({ work_days: 1.5 }).success).toBe(false);
    expect(ratesPatchSchema.safeParse({ work_days: 32 }).success).toBe(false);
  });
  test('accepts work_days: 0 (the lazy sentinel is a valid stored value)', () => {
    expect(ratesPatchSchema.safeParse({ work_days: 0 }).success).toBe(true);
  });
});
