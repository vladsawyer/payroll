import { afterEach, describe, expect, test } from 'bun:test';
import { idempotencyKeys } from '@payrollinc/database/schema';
import { inArray } from 'drizzle-orm';
import { db } from '../../db';
import { sweepIdempotencyKeys } from './cleanup-idempotency';

/**
 * Idempotency 24h TTL sweep (payroll-e9r Test list F, G-15). Deletes by AGE
 * only; `now` injected so no wall-clock dependence. In-flight (in_progress)
 * fresh keys survive.
 */

const keys: string[] = [];

afterEach(async () => {
  if (keys.length) {
    await db.delete(idempotencyKeys).where(inArray(idempotencyKeys.key, keys.splice(0)));
  }
});

async function seedKey(ageMs: number, status: 'in_progress' | 'completed', now: Date) {
  const key = `test-${crypto.randomUUID()}`;
  await db.insert(idempotencyKeys).values({
    key,
    scope: 'sync',
    requestHash: 'h',
    status,
    createdAt: new Date(now.getTime() - ageMs),
  });
  keys.push(key);
  return key;
}

const HOUR = 3600 * 1000;

describe('sweepIdempotencyKeys (F)', () => {
  test('F29: deletes >24h rows, keeps recent', async () => {
    const now = new Date('2026-06-02T12:00:00Z');
    const stale = await seedKey(25 * HOUR, 'completed', now);
    const fresh = await seedKey(1 * HOUR, 'completed', now);
    const deleted = await sweepIdempotencyKeys(now);
    expect(deleted).toBeGreaterThanOrEqual(1);
    const remaining = await db
      .select()
      .from(idempotencyKeys)
      .where(inArray(idempotencyKeys.key, [stale, fresh]));
    const codes = remaining.map((r) => r.key);
    expect(codes).toContain(fresh);
    expect(codes).not.toContain(stale);
  });

  test('F30: boundary — a row exactly 24h old is KEPT (strict < cutoff)', async () => {
    const now = new Date('2026-06-02T12:00:00Z');
    const exactly = await seedKey(24 * HOUR, 'completed', now);
    await sweepIdempotencyKeys(now);
    const remaining = await db
      .select()
      .from(idempotencyKeys)
      .where(inArray(idempotencyKeys.key, [exactly]));
    expect(remaining.length).toBe(1);
  });

  test('F31: no-op safe — all-fresh table deletes 0', async () => {
    const now = new Date('2026-06-02T12:00:00Z');
    await seedKey(1 * HOUR, 'completed', now);
    const deleted = await sweepIdempotencyKeys(now);
    expect(deleted).toBe(0);
  });

  test('F32: fresh in-flight (in_progress <24h) key survives', async () => {
    const now = new Date('2026-06-02T12:00:00Z');
    const inflight = await seedKey(2 * HOUR, 'in_progress', now);
    await sweepIdempotencyKeys(now);
    const remaining = await db
      .select()
      .from(idempotencyKeys)
      .where(inArray(idempotencyKeys.key, [inflight]));
    expect(remaining.length).toBe(1);
  });
});
