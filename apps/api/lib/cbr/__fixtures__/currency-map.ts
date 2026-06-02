import type { CurrencyMap, CurrencyRate } from '../convert';

/**
 * Factory for a per-month currency map (the rate_currencies row shape keyed by
 * code) used by convert/calc unit tests. RUB need not be present — the money
 * layer treats it as the implicit `{rate:1,nominal:1,buy:0,sell:0}` base.
 */
export function makeCurrencyMap(entries: Record<string, CurrencyRate>): CurrencyMap {
  return { ...entries };
}
