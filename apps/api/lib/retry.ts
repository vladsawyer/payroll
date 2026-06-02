/**
 * Exponential-backoff retry (UR-30). The default policy is the CBR/email
 * contract: 3 attempts with 1s/5s sleeps BETWEEN tries (no sleep after the
 * final failure). The same idiom is reused by the email worker (G-16).
 *
 * `sleep` is injectable so tests assert the backoff sequence WITHOUT real
 * delays. On exhaustion the LAST error propagates so the caller can run its
 * failure path (notification + email).
 */

export type WithRetryOptions = {
  /** Total attempts (default 3). */
  attempts?: number;
  /** Sleep (ms) BEFORE attempt n (index n-1). Length should be `attempts-1`. */
  backoffMs?: number[];
  /** Injectable delay; defaults to a real `setTimeout` sleep. */
  sleep?: (ms: number) => Promise<void>;
};

const DEFAULT_ATTEMPTS = 3;
const DEFAULT_BACKOFF_MS = [1000, 5000, 25000];

const realSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export async function withRetry<T>(fn: () => Promise<T>, opts: WithRetryOptions = {}): Promise<T> {
  const attempts = opts.attempts ?? DEFAULT_ATTEMPTS;
  const backoffMs = opts.backoffMs ?? DEFAULT_BACKOFF_MS;
  const sleep = opts.sleep ?? realSleep;

  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      // Sleep only BETWEEN tries — never after the final attempt.
      if (i < attempts - 1) {
        await sleep(backoffMs[i] ?? backoffMs[backoffMs.length - 1] ?? 0);
      }
    }
  }
  throw lastErr;
}
