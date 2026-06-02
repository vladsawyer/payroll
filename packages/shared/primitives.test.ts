import { describe, expect, test } from 'bun:test';
import { fx, id, isoDate, isoDateTime, money, monthKey, spread } from './primitives';

describe('B11: money accepts string decimals up to 4 dp, rejects numbers & junk', () => {
  test('accepts', () => {
    for (const v of ['0', '100', '100.5', '100.1234', '-50.25']) {
      expect(money.parse(v)).toBe(v);
    }
  });
  test('rejects 5 dp', () => {
    expect(money.safeParse('100.12345').success).toBe(false);
  });
  test('rejects thousands separators / non-numeric / empty', () => {
    expect(money.safeParse('1,000').success).toBe(false);
    expect(money.safeParse('abc').success).toBe(false);
    expect(money.safeParse('').success).toBe(false);
  });
  test('rejects the JS NUMBER 100 (G-19/INV-30/31)', () => {
    expect(money.safeParse(100).success).toBe(false);
  });
});

describe('B12: money round-trips losslessly (trailing zeros preserved)', () => {
  test('19.9900', () => {
    expect(money.parse('19.9900')).toBe('19.9900');
  });
});

describe('B13: fx accepts up to 6 dp', () => {
  test('accepts 6 dp', () => {
    expect(fx.parse('1.234567')).toBe('1.234567');
  });
  test('rejects 7 dp', () => {
    expect(fx.safeParse('1.2345678').success).toBe(false);
  });
  test('rejects number', () => {
    expect(fx.safeParse(1.5).success).toBe(false);
  });
});

describe('B14: spread accepts up to 4 dp', () => {
  test('accepts 4 dp', () => {
    expect(spread.parse('0.0150')).toBe('0.0150');
  });
  test('rejects 5 dp', () => {
    expect(spread.safeParse('0.01500').success).toBe(false);
  });
});

describe('B15: isoDateTime accepts UTC ISO timestamps, rejects bare dates', () => {
  test('accepts UTC ts', () => {
    expect(isoDateTime.parse('2026-06-02T00:00:00.000Z')).toBe('2026-06-02T00:00:00.000Z');
  });
  test('rejects bare date', () => {
    expect(isoDateTime.safeParse('2026-06-02').success).toBe(false);
  });
  test('rejects junk', () => {
    expect(isoDateTime.safeParse('not-a-date').success).toBe(false);
  });
});

describe('B16: isoDate accepts YYYY-MM-DD, rejects timestamps', () => {
  test('accepts date', () => {
    expect(isoDate.parse('2026-06-02')).toBe('2026-06-02');
  });
  test('rejects timestamp', () => {
    expect(isoDate.safeParse('2026-06-02T00:00:00Z').success).toBe(false);
  });
  test('rejects non-padded', () => {
    expect(isoDate.safeParse('2026-6-2').success).toBe(false);
  });
});

describe('B17: monthKey accepts YYYY-MM', () => {
  test('accepts', () => {
    expect(monthKey.parse('2026-06')).toBe('2026-06');
  });
  test('regex-level: 2026-13 PASSES (no calendar validity enforced)', () => {
    expect(monthKey.safeParse('2026-13').success).toBe(true);
  });
  test('rejects non-padded / partial', () => {
    expect(monthKey.safeParse('2026-6').success).toBe(false);
    expect(monthKey.safeParse('2026').success).toBe(false);
  });
});

describe('B18: id accepts any non-empty string', () => {
  test('uuid', () => {
    const u = crypto.randomUUID();
    expect(id.parse(u)).toBe(u);
  });
});
