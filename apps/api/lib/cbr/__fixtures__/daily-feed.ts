/**
 * A fixed subset of the real cbr-xml-daily.ru `daily_json.js` feed for tests.
 * RUB is ABSENT from the feed (it is the implicit base). Used by the CBR client
 * parse tests, the cron job tests, and the seed tests — never a live fetch.
 */
export const cbrDailyFixture = {
  Date: '2026-06-02T11:30:00+03:00',
  PreviousDate: '2026-05-31T11:30:00+03:00',
  Timestamp: '2026-06-01T16:00:00+03:00',
  Valute: {
    USD: {
      ID: 'R01235',
      NumCode: '840',
      CharCode: 'USD',
      Nominal: 1,
      Name: 'Доллар США',
      Value: 80.5,
      Previous: 80.1,
    },
    EUR: {
      ID: 'R01239',
      NumCode: '978',
      CharCode: 'EUR',
      Nominal: 1,
      Name: 'Евро',
      Value: 92.3,
      Previous: 91.9,
    },
    JPY: {
      ID: 'R01820',
      NumCode: '392',
      CharCode: 'JPY',
      Nominal: 100,
      Name: 'Японских иен',
      Value: 53.2,
      Previous: 53.0,
    },
  },
} as const;

/** Build an injectable `fetch` stub: either resolves the feed JSON, throws, or counts calls. */
export function makeFeedStub(opts: { ok?: boolean; throws?: boolean; body?: unknown }): {
  fetch: (url: string) => Promise<Response>;
  urls: string[];
  calls: number;
} {
  const urls: string[] = [];
  const stub = {
    urls,
    calls: 0,
    fetch: async (url: string): Promise<Response> => {
      stub.calls++;
      urls.push(url);
      if (opts.throws) {
        throw new Error('network down');
      }
      const status = opts.ok === false ? 500 : 200;
      const body = JSON.stringify(opts.body ?? cbrDailyFixture);
      return new Response(body, { status, headers: { 'content-type': 'application/json' } });
    },
  };
  return stub;
}
