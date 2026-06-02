import { describe, expect, test } from 'bun:test';
import { makeCurrencyMap } from './__fixtures__/currency-map';
import { calcPayout, convertCurrency, formatMoney, roundPayout } from './convert';

/**
 * convert_currency (INV-31) + calc_payout / round_payout (INV-30) — pure,
 * DB-free, string-decimal. These re-export the money.ts helpers (the single
 * money layer); this suite pins the documented INV-30/31 behaviour as the
 * contract splits (payroll-69n) and payments (payroll-b7w) consume.
 */

/* ---- B. convert_currency (INV-31) -------------------------------------- */

describe('convertCurrency FOO→RUB (B5)', () => {
  test('applies buy spread (INV-31: rate/nominal − buy/100): 100 USD * (74 − 0.01) = 7399', () => {
    const map = makeCurrencyMap({ USD: { rate: '74', nominal: 1, buy: '1', sell: '0' } });
    expect(formatMoney(convertCurrency('100', 'USD', 'RUB', map))).toBe('7399.0000');
  });
});

describe('convertCurrency RUB→FOO (B6)', () => {
  test('applies sell spread only (never buy): 7400 / (74 + 0.01)', () => {
    const map = makeCurrencyMap({ USD: { rate: '74', nominal: 1, buy: '0', sell: '1' } });
    const out = formatMoney(convertCurrency('7400', 'RUB', 'USD', map));
    // 7400 / 74.01 = 99.9865... → 4dp half-up
    expect(out).toBe('99.9865');
    // A buy spread present must NOT change the RUB→FOO result (only sell applies).
    const mapWithBuy = makeCurrencyMap({ USD: { rate: '74', nominal: 1, buy: '5', sell: '1' } });
    expect(formatMoney(convertCurrency('7400', 'RUB', 'USD', mapWithBuy))).toBe(out);
  });
});

describe('convertCurrency nominal ≠ 1 (B7)', () => {
  test('JPY rate/nominal = 52/100 = 0.52 per unit', () => {
    const map = makeCurrencyMap({ JPY: { rate: '52', nominal: 100, buy: '0', sell: '0' } });
    expect(formatMoney(convertCurrency('100', 'JPY', 'RUB', map))).toBe('52.0000');
  });
});

describe('convertCurrency FOO→BAR via RUB (B8)', () => {
  test('USD→EUR composes USD→RUB then RUB→EUR (USD.buy then EUR.sell)', () => {
    const map = makeCurrencyMap({
      USD: { rate: '74', nominal: 1, buy: '1', sell: '0' },
      EUR: { rate: '80', nominal: 1, buy: '0', sell: '2' },
    });
    // hand-computed: 100 USD → 100*(74−0.74)=7326 RUB → 7326/(80+1.6)=89.779...
    const direct = convertCurrency('100', 'USD', 'EUR', map);
    const usdToRub = convertCurrency('100', 'USD', 'RUB', map);
    const rubToEur = convertCurrency(usdToRub, 'RUB', 'EUR', map);
    expect(formatMoney(direct)).toBe(formatMoney(rubToEur));
    expect(formatMoney(direct)).not.toBe('92.5000'); // not the naive 74/80 ratio
  });
});

describe('convertCurrency RUB implicit base (B9)', () => {
  test('identical whether RUB absent or present as 1/1/0/0', () => {
    const base = { USD: { rate: '74', nominal: 1, buy: '1', sell: '1' } };
    const without = makeCurrencyMap(base);
    const withRub = makeCurrencyMap({
      ...base,
      RUB: { rate: '1', nominal: 1, buy: '0', sell: '0' },
    });
    expect(formatMoney(convertCurrency('500', 'USD', 'RUB', without))).toBe(
      formatMoney(convertCurrency('500', 'USD', 'RUB', withRub))
    );
  });
});

describe('convertCurrency identity (B10)', () => {
  test('from === to returns the input unchanged, no spread', () => {
    const map = makeCurrencyMap({ USD: { rate: '74', nominal: 1, buy: '5', sell: '5' } });
    expect(formatMoney(convertCurrency('123.4500', 'USD', 'USD', map))).toBe('123.4500');
  });
});

describe('convertCurrency unknown currency (B11)', () => {
  test('a code not in map and not RUB throws', () => {
    const map = makeCurrencyMap({ USD: { rate: '74', nominal: 1, buy: '0', sell: '0' } });
    expect(() => convertCurrency('100', 'ZZZ', 'RUB', map)).toThrow();
  });
});

describe('convertCurrency no float drift (B12)', () => {
  test('a spread that exposes binary-float error yields the exact decimal', () => {
    // 0.1 + 0.2 territory: a spread of 0.1 on a clean rate.
    const map = makeCurrencyMap({ USD: { rate: '10', nominal: 1, buy: '0.1', sell: '0' } });
    // 100 * (10 − 0.001) = 999.9 exactly, never 999.8999999...
    expect(formatMoney(convertCurrency('100', 'USD', 'RUB', map))).toBe('999.9000');
  });
});

/* ---- C. calc_payout + round_payout (INV-30) ---------------------------- */

describe('calcPayout monthly (C13)', () => {
  test('(100000/20)*10 = 50000 RUB, nearest-10', () => {
    const map = makeCurrencyMap({});
    const out = calcPayout('monthly', '100000', 20, '10', 'RUB', 'RUB', map);
    expect(formatMoney(out)).toBe('50000.0000');
  });
});

describe('calcPayout hourly (C14)', () => {
  test('500*160 = 80000 RUB', () => {
    const map = makeCurrencyMap({});
    const out = calcPayout('hourly', '500', 20, '160', 'RUB', 'RUB', map);
    expect(formatMoney(out)).toBe('80000.0000');
  });
});

describe('calcPayout cross-currency gross→payout (C15)', () => {
  test('assignment USD, payout RUB → gross in USD then convert then round', () => {
    const map = makeCurrencyMap({ USD: { rate: '80', nominal: 1, buy: '0', sell: '0' } });
    // monthly gross = (1000/20)*10 = 500 USD → *80 = 40000 RUB → nearest 10
    const out = calcPayout('monthly', '1000', 20, '10', 'USD', 'RUB', map);
    expect(formatMoney(out)).toBe('40000.0000');
  });
});

describe('roundPayout RUB nearest-10 (C16)', () => {
  test("'50004'→50000, '50005'→50010 (half up), '50006'→50010", () => {
    expect(formatMoney(roundPayout('50004', 'RUB'))).toBe('50000.0000');
    expect(formatMoney(roundPayout('50005', 'RUB'))).toBe('50010.0000');
    expect(formatMoney(roundPayout('50006', 'RUB'))).toBe('50010.0000');
  });
});

describe('roundPayout non-RUB half-up to integer (C17)', () => {
  test("'123.50'→124, '123.49'→123", () => {
    expect(formatMoney(roundPayout('123.50', 'USD'))).toBe('124.0000');
    expect(formatMoney(roundPayout('123.49', 'USD'))).toBe('123.0000');
  });
});

describe('calcPayout workDays=0 guard (C18)', () => {
  test('monthly with workDays=0 throws (no divide-by-zero)', () => {
    const map = makeCurrencyMap({});
    expect(() => calcPayout('monthly', '100000', 0, '10', 'RUB', 'RUB', map)).toThrow();
  });
});
