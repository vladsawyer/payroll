import { describe, expect, test } from 'bun:test';
import { computeNextFire } from './scheduler';

/**
 * Next-fire computation for the daily 06:00 Europe/Moscow CBR timer (Test list
 * C). Moscow is permanent UTC+3 (no DST), but the tz math goes via `Intl` so a
 * server in any TZ computes the same MSK instant. 06:00 MSK = 03:00 UTC.
 */

describe('computeNextFire 06:00 Europe/Moscow (C)', () => {
  test('C10: before 06:00 MSK today → today 06:00 MSK (positive, < 24h)', () => {
    // 03:00 UTC = 06:00 MSK exactly; pick 02:00 UTC (05:00 MSK) → fires later today.
    const now = new Date('2026-06-02T02:00:00Z');
    const next = computeNextFire(now);
    expect(next.toISOString()).toBe('2026-06-02T03:00:00.000Z');
    const ms = next.getTime() - now.getTime();
    expect(ms).toBeGreaterThan(0);
    expect(ms).toBeLessThan(24 * 3600 * 1000);
  });

  test('C11: after 06:00 MSK today → tomorrow 06:00 MSK', () => {
    const now = new Date('2026-06-02T04:00:00Z'); // 07:00 MSK
    const next = computeNextFire(now);
    expect(next.toISOString()).toBe('2026-06-03T03:00:00.000Z');
  });

  test('C12: DST-invariant — Jan and Jul both fire at 03:00 UTC', () => {
    const jan = computeNextFire(new Date('2026-01-15T01:00:00Z'));
    const jul = computeNextFire(new Date('2026-07-15T01:00:00Z'));
    expect(jan.toISOString()).toBe('2026-01-15T03:00:00.000Z');
    expect(jul.toISOString()).toBe('2026-07-15T03:00:00.000Z');
  });

  test('C13: exactly 06:00:00 MSK → fires NEXT day (boundary is "next strictly-future 06:00")', () => {
    const now = new Date('2026-06-02T03:00:00Z'); // 06:00:00 MSK exactly
    const next = computeNextFire(now);
    expect(next.toISOString()).toBe('2026-06-03T03:00:00.000Z');
  });
});
