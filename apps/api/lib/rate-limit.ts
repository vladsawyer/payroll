import type { MiddlewareHandler } from 'hono';

/**
 * In-memory token-bucket rate limiter (G-13, F-01).
 *
 * State is a PROCESS-LOCAL `Map` — counters live only in this Bun process and
 * RESET ON RESTART. This is correct for the MVP single-VM deployment
 * (`Bun.serve` in apps/api/index.ts is a single process behind one front
 * proxy). If the deployment ever moves to MULTIPLE API REPLICAS, this MUST be
 * switched to a SHARED STORE (Redis / DB) — otherwise each replica keeps its
 * own bucket and the effective limit multiplies by the replica count.
 *
 * IP is read from `x-forwarded-for` (first hop), falling back to `x-real-ip`,
 * else a single constant key (degrades to one global bucket). This trusts the
 * single front proxy to set `x-forwarded-for`; behind an untrusted/multi-proxy
 * setup the header is spoofable and a different IP-extraction strategy is
 * required.
 */

interface Bucket {
  count: number;
  windowStart: number;
  blockedUntil: number;
}

interface RateLimitOptions {
  /** Max allowed requests per window before blocking. */
  max: number;
  /** Rolling window length in ms. */
  windowMs: number;
  /** How long (ms) a key stays blocked once it exceeds `max`. */
  blockMs: number;
  /** Injectable clock (defaults to Date.now) — drives window/block expiry. */
  now?: () => number;
}

const FALLBACK_KEY = '__no_ip__';

/** First hop of x-forwarded-for, else x-real-ip, else a single global fallback. */
function clientKey(headers: Headers): string {
  const xff = headers.get('x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first;
  }
  const real = headers.get('x-real-ip');
  if (real) return real.trim();
  return FALLBACK_KEY;
}

export function inMemoryRateLimit(options: RateLimitOptions): MiddlewareHandler {
  const { max, windowMs, blockMs } = options;
  const now = options.now ?? Date.now;
  const buckets = new Map<string, Bucket>();

  /** Drop entries whose window has elapsed AND that are no longer blocked. */
  function sweep(t: number): void {
    for (const [key, b] of buckets) {
      const windowElapsed = t - b.windowStart >= windowMs;
      const blockElapsed = t >= b.blockedUntil;
      if (windowElapsed && blockElapsed) {
        buckets.delete(key);
      }
    }
  }

  return async (c, next) => {
    const t = now();
    sweep(t);

    const key = clientKey(c.req.raw.headers);
    let bucket = buckets.get(key);

    if (!bucket) {
      bucket = { count: 0, windowStart: t, blockedUntil: 0 };
      buckets.set(key, bucket);
    }

    // Still serving a lockout?
    if (t < bucket.blockedUntil) {
      return tooMany(c, bucket.blockedUntil - t);
    }

    // Window elapsed (and not blocked) → start a fresh window.
    if (t - bucket.windowStart >= windowMs) {
      bucket.count = 0;
      bucket.windowStart = t;
      bucket.blockedUntil = 0;
    }

    bucket.count += 1;

    if (bucket.count > max) {
      bucket.blockedUntil = t + blockMs;
      return tooMany(c, blockMs);
    }

    return next();
  };

  function tooMany(c: Parameters<MiddlewareHandler>[0], remainingMs: number) {
    c.header('Retry-After', String(Math.ceil(remainingMs / 1000)));
    return c.json({ error: 'Слишком много попыток входа' }, 429);
  }
}

/**
 * Pre-configured login limiter: 10 attempts / 60s / 15-min (900s) lockout.
 * Mount on the sign-in path only (NOT all of /api/v1/auth).
 */
export const loginRateLimit = inMemoryRateLimit({
  max: 10,
  windowMs: 60_000,
  blockMs: 900_000,
});
