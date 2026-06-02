import { describe, expect, test } from 'bun:test';
import { cbrDailyFixture, makeFeedStub } from './__fixtures__/daily-feed';
import { fetchCbrArchive, fetchCbrDaily, rateForCurrency } from './client';

/**
 * CBR client parse (payroll-e9r Test list B). The feed `fetch` is ALWAYS
 * injected — no live HTTP. RUB is absent from the feed (implicit base) and the
 * client exposes it as {rate:1, nominal:1}.
 */

describe('fetchCbrDaily (B5)', () => {
  test('parses Valute keyed by CharCode', async () => {
    const stub = makeFeedStub({});
    const result = await fetchCbrDaily(stub.fetch);
    expect(result.valutes.get('USD')).toEqual({ nominal: 1, value: 80.5, name: 'Доллар США' });
    expect(result.valutes.get('JPY')?.nominal).toBe(100);
    expect(result.date).toBe(cbrDailyFixture.Date);
    expect(stub.urls[0]).toBe('https://www.cbr-xml-daily.ru/daily_json.js');
  });
});

describe('rateForCurrency RUB implicit base (B6)', () => {
  test('RUB → {rate:1, nominal:1}, not undefined', async () => {
    const stub = makeFeedStub({});
    const result = await fetchCbrDaily(stub.fetch);
    expect(rateForCurrency(result, 'RUB')).toEqual({ rate: 1, nominal: 1 });
    // a foreign currency maps to its feed value
    expect(rateForCurrency(result, 'USD')).toEqual({ rate: 80.5, nominal: 1 });
    // a currency absent from the feed (and not RUB) → null
    expect(rateForCurrency(result, 'GBP')).toBeNull();
  });
});

describe('fetchCbrArchive (B7)', () => {
  test('builds archive/YYYY/MM/DD URL and parses identically', async () => {
    const stub = makeFeedStub({});
    const result = await fetchCbrArchive('2026-06-30', stub.fetch);
    expect(stub.urls[0]).toBe('https://www.cbr-xml-daily.ru/archive/2026/06/30/daily_json.js');
    expect(result.valutes.get('USD')?.value).toBe(80.5);
  });
});

describe('fetchCbrDaily network failure (B8)', () => {
  test('rejects → throws typed error (so withRetry can catch); no partial result', async () => {
    const stub = makeFeedStub({ throws: true });
    expect(fetchCbrDaily(stub.fetch)).rejects.toThrow();
  });

  test('non-2xx status → throws (not a silent empty map)', async () => {
    const stub = makeFeedStub({ ok: false });
    expect(fetchCbrDaily(stub.fetch)).rejects.toThrow();
  });
});

describe('fetchCbrDaily malformed feed (B9)', () => {
  test('missing Valute → throws a parse error, not an empty map', async () => {
    const stub = makeFeedStub({ body: { Date: 'x' } });
    expect(fetchCbrDaily(stub.fetch)).rejects.toThrow();
  });
});
