import { describe, expect, it } from 'bun:test';
import {
  add,
  type CurrencyMap,
  calcPayout,
  convertCurrency,
  div,
  formatMoney,
  mul,
  parseMoney,
  roundPayout,
  sub,
} from './money';

/**
 * In-test currency map (INV-31). No DB seed — all literals. RUB itself need
 * not be present (it is the pivot). Spreads are percentages (buy/sell /100).
 */
const map: CurrencyMap = {
  USD: { rate: '90.5', nominal: 1, buy: '0.5', sell: '0.7' },
  EUR: { rate: '99', nominal: 1, buy: '0.4', sell: '0.3' },
  JPY: { rate: '60', nominal: 100, buy: '0', sell: '0' },
};

describe('A. Decimal core', () => {
  it('1. parseMoney/formatMoney round-trips a canonical 4-dp string', () => {
    expect(formatMoney(parseMoney('100.0000'))).toBe('100.0000');
  });

  it('2. parseMoney normalises shorter inputs to 4 dp', () => {
    expect(formatMoney(parseMoney('100'))).toBe('100.0000');
    expect(formatMoney(parseMoney('100.5'))).toBe('100.5000');
  });

  it('3. add("0.1","0.2") is exactly "0.3000" (no float drift)', () => {
    expect(formatMoney(add('0.1', '0.2'))).toBe('0.3000');
  });

  it('4. sub/mul/div happy path with exact strings', () => {
    expect(formatMoney(sub('5', '2'))).toBe('3.0000');
    expect(formatMoney(mul('1.5', '2'))).toBe('3.0000');
    expect(formatMoney(div('3', '2'))).toBe('1.5000');
  });

  it('5. no-float-drift on large numeric(20,4) values', () => {
    expect(formatMoney(add('99999999999999.9999', '0.0001'))).toBe('100000000000000.0000');
    expect(formatMoney(mul('99999999999999.9999', '1'))).toBe('99999999999999.9999');
  });

  it('6. negative values parse/format/arith correctly', () => {
    expect(formatMoney(sub('0', '0.0001'))).toBe('-0.0001');
    expect(formatMoney(parseMoney('-12.34'))).toBe('-12.3400');
  });
});

describe('B. roundPayout — RUB nearest-10 (half-up)', () => {
  it('7. 15 -> 20', () => {
    expect(formatMoney(roundPayout('15', 'RUB'))).toBe('20.0000');
  });
  it('8. 14 -> 10', () => {
    expect(formatMoney(roundPayout('14', 'RUB'))).toBe('10.0000');
  });
  it('9. 25 -> 30 (tie half-up)', () => {
    expect(formatMoney(roundPayout('25', 'RUB'))).toBe('30.0000');
  });
  it('10. 9054.9 -> 9050; 9055 -> 9060 (tie)', () => {
    expect(formatMoney(roundPayout('9054.9', 'RUB'))).toBe('9050.0000');
    expect(formatMoney(roundPayout('9055', 'RUB'))).toBe('9060.0000');
  });
  it('11. negative RUB ties away from zero', () => {
    expect(formatMoney(roundPayout('-15', 'RUB'))).toBe('-20.0000');
    expect(formatMoney(roundPayout('-25', 'RUB'))).toBe('-30.0000');
  });
  it('12. result is exact and re-formatMoney-able to numeric(20,4)', () => {
    expect(formatMoney(roundPayout('9054.9', 'RUB'))).toBe('9050.0000');
  });
});

describe('C. roundPayout — non-RUB half-up to integer', () => {
  it('13. 100.5 -> 101; 100.4 -> 100; 100.49 -> 100', () => {
    expect(formatMoney(roundPayout('100.5', 'USD'))).toBe('101.0000');
    expect(formatMoney(roundPayout('100.4', 'USD'))).toBe('100.0000');
    expect(formatMoney(roundPayout('100.49', 'USD'))).toBe('100.0000');
  });
  it('14. tie away from zero: 2.5 -> 3; -100.5 -> -101', () => {
    expect(formatMoney(roundPayout('2.5', 'USD'))).toBe('3.0000');
    expect(formatMoney(roundPayout('-100.5', 'USD'))).toBe('-101.0000');
  });
});

describe('D. convertCurrency (INV-31)', () => {
  it('15. X->X identity, no spread', () => {
    expect(formatMoney(convertCurrency('100', 'USD', 'USD', map))).toBe('100.0000');
  });
  it('16. FOO->RUB with buy spread', () => {
    // 100 * (90.5 - 0.5/100) = 100 * 90.495 = 9049.5
    expect(formatMoney(convertCurrency('100', 'USD', 'RUB', map))).toBe('9049.5000');
  });
  it('17. RUB->FOO with sell spread (4-dp quantised)', () => {
    // 9056.35 / (90.5 + 0.7/100) = 9056.35 / 90.507 = 100.0624...
    expect(formatMoney(convertCurrency('9056.35', 'RUB', 'USD', map))).toBe('100.0624');
  });
  it('18. nominal != 1 (JPY)', () => {
    // 1000 * (60/100 - 0) = 1000 * 0.6 = 600
    expect(formatMoney(convertCurrency('1000', 'JPY', 'RUB', map))).toBe('600.0000');
  });
  it('19. FOO->BAR cross via RUB (intermediate NOT pre-rounded)', () => {
    // USD->RUB = 9049.5 ; RUB->EUR = 9049.5 / (99 + 0.3/100) = 9049.5 / 99.003
    expect(formatMoney(convertCurrency('100', 'USD', 'EUR', map))).toBe('91.4063');
  });
  it('20. missing currency throws', () => {
    expect(() => convertCurrency('100', 'GBP', 'RUB', map)).toThrow();
  });
});

describe('E. calcPayout (INV-30)', () => {
  it('21. monthly, no conversion, RUB-rounded', () => {
    // (160000/20)*10 = 80000
    expect(formatMoney(calcPayout('monthly', '160000', 20, '10', 'RUB', 'RUB', map))).toBe(
      '80000.0000'
    );
  });
  it('22. hourly, no conversion, RUB-rounded', () => {
    // 500*8 = 4000
    expect(formatMoney(calcPayout('hourly', '500', 0, '8', 'RUB', 'RUB', map))).toBe('4000.0000');
  });
  it('23. monthly with cross-currency (USD rate -> RUB payout)', () => {
    // gross = (90500/20)*10 = 45250 USD
    // convert USD->RUB = 45250 * 90.495 = 4094898.75 -> RUB-round nearest 10 -> 4094900
    expect(formatMoney(calcPayout('monthly', '90500', 20, '10', 'USD', 'RUB', map))).toBe(
      '4094900.0000'
    );
  });
  it('24. doubling rate doubles pre-round gross (linear; no re-resolution)', () => {
    const a = calcPayout('hourly', '500', 0, '8', 'USD', 'USD', map); // 4000 USD -> round 4000
    const b = calcPayout('hourly', '1000', 0, '8', 'USD', 'USD', map); // 8000 USD -> round 8000
    expect(formatMoney(a)).toBe('4000.0000');
    expect(formatMoney(b)).toBe('8000.0000');
  });
});
