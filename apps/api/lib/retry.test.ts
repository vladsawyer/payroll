import { describe, expect, test } from 'bun:test';
import { withRetry } from './retry';

/**
 * withRetry backoff (UR-30): 3 attempts, sleeps 1s/5s between tries (no sleep
 * after the final failure). `sleep` is injected so backoff is asserted by
 * recording the ms sequence WITHOUT real delays.
 */

function recordingSleep() {
  const ms: number[] = [];
  return { ms, sleep: async (n: number) => void ms.push(n) };
}

describe('withRetry (A)', () => {
  test('A1: success first try → returns value, sleep never called, fn once', async () => {
    const { ms, sleep } = recordingSleep();
    let calls = 0;
    const out = await withRetry(
      async () => {
        calls++;
        return 'ok';
      },
      { sleep }
    );
    expect(out).toBe('ok');
    expect(calls).toBe(1);
    expect(ms).toEqual([]);
  });

  test('A2: succeeds on 2nd attempt → sleep once with 1000', async () => {
    const { ms, sleep } = recordingSleep();
    let calls = 0;
    const out = await withRetry(
      async () => {
        calls++;
        if (calls < 2) throw new Error('transient');
        return 'ok';
      },
      { sleep }
    );
    expect(out).toBe('ok');
    expect(calls).toBe(2);
    expect(ms).toEqual([1000]);
  });

  test('A3: exhaustion → fn 3x, sleeps [1000,5000], final error propagates', async () => {
    const { ms, sleep } = recordingSleep();
    let calls = 0;
    let err: unknown;
    try {
      await withRetry(
        async () => {
          calls++;
          throw new Error(`boom-${calls}`);
        },
        { sleep }
      );
    } catch (e) {
      err = e;
    }
    expect(calls).toBe(3);
    expect(ms).toEqual([1000, 5000]);
    expect((err as Error).message).toBe('boom-3');
  });

  test('A4: explicit 4-attempt config sleeps 1s/5s/25s between its 4 tries', async () => {
    const { ms, sleep } = recordingSleep();
    let calls = 0;
    try {
      await withRetry(
        async () => {
          calls++;
          throw new Error('x');
        },
        { sleep, attempts: 4, backoffMs: [1000, 5000, 25000] }
      );
    } catch {
      /* expected */
    }
    expect(calls).toBe(4);
    expect(ms).toEqual([1000, 5000, 25000]);
  });
});
