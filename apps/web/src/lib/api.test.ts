/**
 * `request()` header-merge tests (payroll-2gd). The bug: `...init` was spread
 * AFTER `headers`, so a caller passing a custom header (e.g. `If-Match`)
 * re-spread `init.headers` over the merged object and dropped the default
 * `content-type: application/json` — sending json bodies as text/plain → the
 * server's zValidator rejected them with 422. These tests pin the merged init so
 * the regression can't return.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, request } from './api';

function mockFetch(status = 200, body: unknown = {}) {
  const fetchMock = vi.fn(
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      })
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function headersOf(init: RequestInit): Record<string, string> {
  const h = init.headers as Record<string, string>;
  // Normalize keys to lower-case for case-insensitive assertions.
  return Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('request() header merge', () => {
  it('always sends content-type: application/json by default', async () => {
    const f = mockFetch();
    await request('/rates/2026-06', { method: 'PATCH', body: '{}' });
    const [, init] = f.mock.calls[0] as [string, RequestInit];
    expect(headersOf(init)['content-type']).toBe('application/json');
  });

  it('a custom If-Match header keeps content-type AND the body (the 422 repro)', async () => {
    const f = mockFetch();
    await request('/rates/2026-06', {
      method: 'PATCH',
      headers: { 'If-Match': '7' },
      body: JSON.stringify({ work_days: 21 }),
    });
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    const headers = headersOf(init);

    expect(url).toBe('/api/v1/rates/2026-06');
    expect(init.method).toBe('PATCH');
    // BOTH must survive: the caller's If-Match and the default json content-type.
    expect(headers['if-match']).toBe('7');
    expect(headers['content-type']).toBe('application/json');
    expect(init.body).toBe(JSON.stringify({ work_days: 21 }));
    expect(init.credentials).toBe('include');
  });

  it('a caller may still override content-type explicitly', async () => {
    const f = mockFetch();
    await request('/x', { headers: { 'content-type': 'text/plain' }, body: 'hi' });
    const [, init] = f.mock.calls[0] as [string, RequestInit];
    expect(headersOf(init)['content-type']).toBe('text/plain');
  });

  it('preserves an Idempotency-Key alongside content-type (timesheet sync)', async () => {
    const f = mockFetch();
    await request('/clients/c1/timesheet/sync', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'abc-123' },
      body: JSON.stringify({ month: '2026-06' }),
    });
    const [, init] = f.mock.calls[0] as [string, RequestInit];
    const headers = headersOf(init);
    expect(headers['idempotency-key']).toBe('abc-123');
    expect(headers['content-type']).toBe('application/json');
  });

  it('throws ApiError carrying status + server message on non-2xx', async () => {
    mockFetch(422, { error: 'Невалидное тело' });
    await expect(request('/rates/2026-06', { method: 'PATCH', body: '{}' })).rejects.toMatchObject({
      status: 422,
      message: 'Невалидное тело',
    });
    await expect(request('/x')).rejects.toBeInstanceOf(ApiError);
  });
});
