import { describe, expect, test } from 'bun:test';
import app from '../../app';

/**
 * Integration: the login rate-limiter is mounted on the sign-in path ONLY,
 * before the Better Auth handler — so the 11th sign-in attempt from one IP is
 * rejected by the limiter regardless of credential validity, while other auth
 * paths (get-session / forget-password) are never throttled.
 */
describe('sign-in rate-limit mount', () => {
  const ip = '203.0.113.10';

  async function signIn() {
    return app.request('/api/v1/auth/sign-in/email', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify({ email: 'nobody@example.invalid', password: 'wrong-password-xyz' }),
    });
  }

  test('11th sign-in attempt from the same IP is 429 from the limiter (before auth)', async () => {
    let last: Response | undefined;
    for (let i = 0; i < 11; i++) {
      last = await signIn();
    }
    expect(last?.status).toBe(429);
    expect(await last?.json()).toEqual({ error: 'Слишком много попыток входа' });
    expect(last?.headers.get('Retry-After')).toBeTruthy();
  });

  test('non-sign-in auth path is NOT throttled after the sign-in bucket is exhausted', async () => {
    // The sign-in bucket for `ip` is already exhausted by the previous test;
    // get-session on the same IP must still pass through (not blanket-limited).
    const res = await app.request('/api/v1/auth/get-session', {
      headers: { 'x-forwarded-for': ip },
    });
    expect(res.status).not.toBe(429);
  });
});
