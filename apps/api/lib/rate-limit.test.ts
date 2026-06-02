import { describe, expect, mock, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { Hono } from 'hono';
import { inMemoryRateLimit } from './rate-limit';

/**
 * Build a throwaway app wrapping the limiter around a spied handler so each
 * test can drive requests with a controllable clock + IP and assert whether the
 * wrapped handler actually ran.
 */
function makeApp(opts: { max?: number; windowMs?: number; blockMs?: number; now?: () => number }) {
  const handler = mock((c: any) => c.json({ ok: true }));
  const app = new Hono();
  app.use(
    '*',
    inMemoryRateLimit({
      max: opts.max ?? 10,
      windowMs: opts.windowMs ?? 60_000,
      blockMs: opts.blockMs ?? 900_000,
      now: opts.now,
    })
  );
  app.get('/x', handler);
  return { app, handler };
}

function req(app: Hono, ip = '1.1.1.1') {
  return app.request('/x', { headers: { 'x-forwarded-for': ip } });
}

describe('inMemoryRateLimit', () => {
  test('allows up to max requests in the window', async () => {
    const { app, handler } = makeApp({ max: 10 });
    for (let i = 0; i < 10; i++) {
      const res = await req(app);
      expect(res.status).toBe(200);
    }
    expect(handler).toHaveBeenCalledTimes(10);
  });

  test('blocks the (max+1)th request with 429 and the ru message; handler does not run', async () => {
    const { app, handler } = makeApp({ max: 10 });
    for (let i = 0; i < 10; i++) await req(app);
    const res = await req(app);
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: 'Слишком много попыток входа' });
    expect(handler).toHaveBeenCalledTimes(10); // 11th never reached the handler
  });

  test('Retry-After header is an int in (0, 900] and equals ceil(remaining block / 1000)', async () => {
    let t = 0;
    const { app } = makeApp({ max: 10, blockMs: 900_000, now: () => t });
    for (let i = 0; i < 10; i++) await req(app);
    const res = await req(app);
    expect(res.status).toBe(429);
    const retry = Number(res.headers.get('Retry-After'));
    expect(Number.isInteger(retry)).toBe(true);
    expect(retry).toBeGreaterThan(0);
    expect(retry).toBeLessThanOrEqual(900);
    expect(retry).toBe(900);
  });

  test('stays blocked for the whole window (clock advanced but < blockMs)', async () => {
    let t = 0;
    const { app, handler } = makeApp({ max: 10, blockMs: 900_000, now: () => t });
    for (let i = 0; i < 10; i++) await req(app);
    await req(app); // triggers the block
    const callsAtBlock = handler.mock.calls.length;
    for (const adv of [1_000, 100_000, 899_000]) {
      t = adv;
      const res = await req(app);
      expect(res.status).toBe(429);
    }
    expect(handler.mock.calls.length).toBe(callsAtBlock); // never ran during block
  });

  test('counter resets after block + window elapse', async () => {
    let t = 0;
    const { app, handler } = makeApp({ max: 10, windowMs: 60_000, blockMs: 900_000, now: () => t });
    for (let i = 0; i < 10; i++) await req(app);
    await req(app); // 429, sets blockedUntil ~ 900_000
    const callsBefore = handler.mock.calls.length;
    t = 900_001; // past the block
    const res = await req(app);
    expect(res.status).toBe(200);
    expect(handler.mock.calls.length).toBe(callsBefore + 1); // handler ran again
  });

  test('per-IP isolation: one IP blocked, another still allowed', async () => {
    const { app } = makeApp({ max: 10 });
    for (let i = 0; i < 11; i++) await req(app, '10.0.0.1');
    const blocked = await req(app, '10.0.0.1');
    expect(blocked.status).toBe(429);
    const other = await req(app, '10.0.0.2');
    expect(other.status).toBe(200);
  });

  test('keys on x-real-ip when x-forwarded-for absent', async () => {
    const { app } = makeApp({ max: 10 });
    for (let i = 0; i < 11; i++) {
      await app.request('/x', { headers: { 'x-real-ip': '9.9.9.9' } });
    }
    const res = await app.request('/x', { headers: { 'x-real-ip': '9.9.9.9' } });
    expect(res.status).toBe(429);
    // Different x-real-ip is an independent bucket.
    const other = await app.request('/x', { headers: { 'x-real-ip': '8.8.8.8' } });
    expect(other.status).toBe(200);
  });

  test('x-forwarded-for keys on the first hop', async () => {
    const { app } = makeApp({ max: 10 });
    for (let i = 0; i < 11; i++) {
      await app.request('/x', { headers: { 'x-forwarded-for': 'a.a.a.a, b.b.b.b' } });
    }
    // Same first hop is blocked even with a different second hop.
    const res = await app.request('/x', {
      headers: { 'x-forwarded-for': 'a.a.a.a, c.c.c.c' },
    });
    expect(res.status).toBe(429);
  });

  test('lazy sweep: a fully-elapsed bucket is reset so the same key gets a fresh 200', async () => {
    let t = 0;
    const { app } = makeApp({ max: 10, windowMs: 60_000, blockMs: 900_000, now: () => t });
    for (let i = 0; i < 11; i++) await req(app, '7.7.7.7'); // exhaust + block
    expect((await req(app, '7.7.7.7')).status).toBe(429);
    t = 1_000_000; // past window + block
    // A different key call drives the sweep; the old key then gets a fresh bucket.
    await req(app, '6.6.6.6');
    const res = await req(app, '7.7.7.7');
    expect(res.status).toBe(200);
  });

  test('source documents the process-local / multi-replica warning (G-13)', () => {
    const src = readFileSync(new URL('./rate-limit.ts', import.meta.url), 'utf8');
    expect(/process-local/i.test(src)).toBe(true);
    expect(/multi-replica|shared store|Redis/i.test(src)).toBe(true);
  });
});
