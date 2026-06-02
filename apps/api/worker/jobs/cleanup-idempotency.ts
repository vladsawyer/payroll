import { idempotencyKeys } from '@payrollinc/database/schema';
import { lt } from 'drizzle-orm';
import { db } from '../../db';

/**
 * Idempotency 24h TTL sweep (payroll-e9r / G-15). Hourly
 * `DELETE FROM idempotency_keys WHERE created_at < now − 24h`. Deletes by AGE
 * ONLY — never touches in-flight (`in_progress`) keys younger than 24h (long
 * after any in-flight request). No-op-safe on an empty / all-fresh table.
 *
 * The cutoff is STRICT `<`: a row at exactly `now − 24h` is kept, so the
 * boundary cannot silently flip. `now` is injectable for deterministic tests.
 * Returns the number of rows removed.
 */

const TTL_MS = 24 * 3600 * 1000;

export async function sweepIdempotencyKeys(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - TTL_MS);
  const deleted = await db
    .delete(idempotencyKeys)
    .where(lt(idempotencyKeys.createdAt, cutoff))
    .returning({ key: idempotencyKeys.key });
  return deleted.length;
}
