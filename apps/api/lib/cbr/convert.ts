/**
 * Currency conversion + payout math for the rates feature (INV-30 / INV-31).
 *
 * This is a THIN re-export of the single money layer (`apps/api/lib/money.ts`,
 * payroll-ko7) so the rates feature, payment splits (payroll-69n) and payments
 * (payroll-b7w) all import the same `convertCurrency`/`calcPayout`/`roundPayout`
 * from one place — there is exactly one money implementation, never a second.
 *
 * Do NOT reimplement the formulas here; money.ts owns the scaled-BigInt math.
 */
export {
  add,
  type CurrencyMap,
  type CurrencyRate,
  calcPayout,
  convertCurrency,
  type Decimal,
  div,
  formatMoney,
  mul,
  type PayoutKind,
  parseMoney,
  roundPayout,
  sub,
} from '../money';
