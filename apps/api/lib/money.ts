/**
 * Exact decimal money layer (INV-30, INV-31, INV-41).
 *
 * Money is `numeric(20,4)`, FX rate `numeric(20,6)`, spread `numeric(8,4)`.
 * NEVER use JS `number` for arithmetic here — all math runs on scaled `BigInt`
 * so large `numeric(20,4)` values and non-terminating divisions round-trip
 * without float drift. Drizzle returns `numeric` columns as JS `string`, so
 * `parseMoney`/`formatMoney` consume/emit DB-canonical strings.
 *
 * Internal representation: every `Decimal` is a `BigInt` mantissa scaled by a
 * fixed number of GUARD digits (`SCALE`). Money is presented at 4 dp via
 * `formatMoney`; the extra guard digits exist so intermediate results of
 * division (RUB→FOO, cross-currency) are NOT pre-rounded — we only quantise to
 * 4 dp at the boundary.
 */

/** Public-facing decimal value (opaque scaled BigInt). */
export type Decimal = { readonly v: bigint };

/** Money is presented at 4 dp (numeric(20,4)). */
const MONEY_DP = 4;

/**
 * Internal guard scale. Large enough that division (FX, cross-currency) keeps
 * far more precision than the final 4-dp quantisation needs, so intermediates
 * are never pre-rounded. 18 guard digits comfortably covers numeric(20,6) FX
 * with denominator division.
 */
const SCALE = 18;
const SCALE_FACTOR = 10n ** BigInt(SCALE);

/** Number of digits a percentage spread is divided by (buy/sell are `/100`). */
const PERCENT = 100n;

function decFromScaled(v: bigint): Decimal {
  return { v };
}

/**
 * Parse a decimal string (any dp, optional leading `-`) into the internal
 * scaled-BigInt domain. Rejects exponents / non-numeric input.
 */
export function parseMoney(input: string): Decimal {
  const s = input.trim();
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) {
    throw new Error(`Invalid decimal string: ${JSON.stringify(input)}`);
  }
  const sign = m[1] === '-' ? -1n : 1n;
  const intPart = m[2];
  const fracPart = m[3] ?? '';
  // Pad/truncate fraction to SCALE guard digits (input never exceeds SCALE dp
  // in practice; truncation here is exact for the precisions we accept).
  const frac = (fracPart + '0'.repeat(SCALE)).slice(0, SCALE);
  const mantissa = BigInt(intPart + frac);
  return decFromScaled(sign * mantissa);
}

/** Round a scaled BigInt down to `dp` decimal places using half-up (away from zero on ties). */
function quantizeHalfUp(v: bigint, dp: number): bigint {
  const dropDigits = SCALE - dp;
  if (dropDigits <= 0) {
    return v;
  }
  const factor = 10n ** BigInt(dropDigits);
  const sign = v < 0n ? -1n : 1n;
  const abs = sign < 0n ? -v : v;
  const q = abs / factor;
  const rem = abs % factor;
  // half-up: round away from zero when remainder * 2 >= factor.
  const rounded = rem * 2n >= factor ? q + 1n : q;
  return sign * rounded * factor;
}

/**
 * Format a Decimal as a DB-canonical fixed-4-dp string (`"100.0000"`),
 * quantising via half-up. No exponent, no thousands separator.
 */
export function formatMoney(d: Decimal): string {
  const quantized = quantizeHalfUp(d.v, MONEY_DP);
  const sign = quantized < 0n ? '-' : '';
  const abs = quantized < 0n ? -quantized : quantized;
  const digits = (abs / SCALE_FACTOR).toString();
  const fracScaled = abs % SCALE_FACTOR;
  // Take the top MONEY_DP digits of the SCALE-digit fraction.
  const fracStr = fracScaled.toString().padStart(SCALE, '0').slice(0, MONEY_DP);
  return `${sign}${digits}.${fracStr}`;
}

export function add(a: string | Decimal, b: string | Decimal): Decimal {
  return decFromScaled(toDec(a).v + toDec(b).v);
}

export function sub(a: string | Decimal, b: string | Decimal): Decimal {
  return decFromScaled(toDec(a).v - toDec(b).v);
}

export function mul(a: string | Decimal, b: string | Decimal): Decimal {
  // (a*F) * (b*F) = ab*F^2 → divide once by F to return to F-scaled.
  return decFromScaled((toDec(a).v * toDec(b).v) / SCALE_FACTOR);
}

export function div(a: string | Decimal, b: string | Decimal): Decimal {
  const bv = toDec(b).v;
  if (bv === 0n) {
    throw new Error('Division by zero');
  }
  // (a*F) / (b*F) loses scale; pre-multiply numerator by F to keep F-scaled.
  return decFromScaled((toDec(a).v * SCALE_FACTOR) / bv);
}

function toDec(x: string | Decimal): Decimal {
  return typeof x === 'string' ? parseMoney(x) : x;
}

/**
 * Round a payout amount (INV-30). RUB → nearest 10, half-up on the tens place;
 * every other currency → half-up to the nearest integer. Half-up is away from
 * zero on ties (`2.5→3`, `−2.5→−3`, RUB `25→30`, `−25→−30`). Implemented on the
 * scaled BigInt — never JS `Math.round`.
 */
export function roundPayout(amount: string | Decimal, currency: string): Decimal {
  const d = toDec(amount);
  if (currency === 'RUB') {
    return decFromScaled(roundToStep(d.v, 10n));
  }
  return decFromScaled(roundToStep(d.v, 1n));
}

/** Round a SCALE-scaled BigInt to the nearest multiple of `step` (an integer), half-up away from zero. */
function roundToStep(v: bigint, step: bigint): bigint {
  const stepScaled = step * SCALE_FACTOR;
  const sign = v < 0n ? -1n : 1n;
  const abs = sign < 0n ? -v : v;
  const q = abs / stepScaled;
  const rem = abs % stepScaled;
  const rounded = rem * 2n >= stepScaled ? q + 1n : q;
  return sign * rounded * stepScaled;
}

/** A single currency's month rate row, keyed in `CurrencyMap` by code. */
export type CurrencyRate = {
  /** numeric(20,6) as string. */
  rate: string;
  /** smallint. */
  nominal: number;
  /** numeric(8,4) buy spread (percent) as string. */
  buy: string;
  /** numeric(8,4) sell spread (percent) as string. */
  sell: string;
};

/** Month currency map keyed by 3-letter code. RUB (the pivot) need not appear. */
export type CurrencyMap = Record<string, CurrencyRate>;

function requireRate(map: CurrencyMap, code: string): CurrencyRate {
  const r = map[code];
  if (!r) {
    throw new Error(`Currency not in map: ${code}`);
  }
  return r;
}

/** rate/nominal for a currency, in the scaled domain. */
function rateOverNominal(r: CurrencyRate): Decimal {
  return div(parseMoney(r.rate), decFromScaled(BigInt(r.nominal) * SCALE_FACTOR));
}

/** spread/100 for a buy or sell spread string, in the scaled domain. */
function spreadFraction(spread: string): Decimal {
  return div(parseMoney(spread), decFromScaled(PERCENT * SCALE_FACTOR));
}

/**
 * Convert `amount` from `from` to `to` (INV-31), all math in the Decimal domain
 * with guard digits — intermediate RUB is NOT pre-rounded.
 *
 *   FOO→RUB = amount * (rate/nominal − buy/100)
 *   RUB→FOO = amount / (rate/nominal + sell/100)
 *   FOO→BAR = FOO→RUB then RUB→BAR (cross via RUB)
 *   X→X     = identity (no spread)
 */
export function convertCurrency(
  amount: string | Decimal,
  from: string,
  to: string,
  map: CurrencyMap
): Decimal {
  if (from === to) {
    return toDec(amount);
  }
  if (from === 'RUB') {
    return rubToForeign(toDec(amount), to, map);
  }
  if (to === 'RUB') {
    return foreignToRub(toDec(amount), from, map);
  }
  // Cross via RUB; intermediate kept at full guard precision.
  const inRub = foreignToRub(toDec(amount), from, map);
  return rubToForeign(inRub, to, map);
}

function foreignToRub(amount: Decimal, from: string, map: CurrencyMap): Decimal {
  const r = requireRate(map, from);
  const effective = sub(rateOverNominal(r), spreadFraction(r.buy));
  return mul(amount, effective);
}

function rubToForeign(amount: Decimal, to: string, map: CurrencyMap): Decimal {
  const r = requireRate(map, to);
  const effective = add(rateOverNominal(r), spreadFraction(r.sell));
  return div(amount, effective);
}

/** Payout kind (INV-30). Effective `rate`/`workDays` are RESOLVED BY THE CALLER. */
export type PayoutKind = 'monthly' | 'hourly';

/**
 * Compute a payout (INV-30). `rate` and `workDays` are already resolved by the
 * caller (effective-rate resolvers live in epic payroll-n61) — this function
 * does NOT resolve rates.
 *
 *   monthly gross = (rate / workDays) * worked   (in rateCurrency)
 *   hourly  gross = rate * worked                (in rateCurrency)
 *   → convertCurrency(gross, rateCurrency, payoutCurrency)
 *   → roundPayout(result, payoutCurrency)
 */
export function calcPayout(
  kind: PayoutKind,
  rate: string | Decimal,
  workDays: number,
  worked: string | Decimal,
  rateCurrency: string,
  payoutCurrency: string,
  map: CurrencyMap
): Decimal {
  let gross: Decimal;
  if (kind === 'monthly') {
    if (workDays <= 0) {
      throw new Error('monthly calcPayout requires workDays > 0');
    }
    const perDay = div(toDec(rate), decFromScaled(BigInt(workDays) * SCALE_FACTOR));
    gross = mul(perDay, worked);
  } else {
    gross = mul(toDec(rate), worked);
  }
  const converted = convertCurrency(gross, rateCurrency, payoutCurrency, map);
  return roundPayout(converted, payoutCurrency);
}
