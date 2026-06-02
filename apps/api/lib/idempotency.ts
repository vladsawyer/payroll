import { createHash } from 'node:crypto';
import { idempotencyKeys } from '@payrollinc/database/schema';
import { eq } from 'drizzle-orm';
import type { DbHandle } from './guards';

/**
 * Idempotency primitive (G-15 / F-36). Generic over a `scope` column so it is
 * reusable across mutating endpoints (sync, splits, defer, …). Pure helpers over
 * a `tx` — the whole flow (begin → apply → complete) runs in ONE transaction
 * (INV-32); on replay/conflict/in-progress `beginIdempotent` returns early
 * before any write.
 */

/** The logical request fingerprint used to detect "same key, different request". */
export type RequestFingerprint = {
  method: string;
  path: string;
  clientId: string;
  month: string;
  /** Optional body — empty for sync (the source is the persisted timesheet). */
  body?: unknown;
};

/**
 * sha256 hex of a canonical (stable-key-order) JSON of the request fingerprint.
 * The body for sync is effectively empty, so the hash keys on
 * method+path+clientId+month — enough to detect a key reused with a different
 * request (G-15).
 */
export function canonicalRequestHash(fp: RequestFingerprint): string {
  const canonical = JSON.stringify({
    method: fp.method,
    path: fp.path,
    clientId: fp.clientId,
    month: fp.month,
    body: fp.body ?? null,
  });
  return createHash('sha256').update(canonical).digest('hex');
}

/** The result of `beginIdempotent` — the G-15 state machine branch. */
export type BeginResult =
  | { state: 'fresh' }
  | { state: 'in_progress' }
  | { state: 'conflict_hash' }
  | { state: 'replay'; responseJson: unknown; statusCode: number };

export type BeginArgs = { key: string; scope: string; requestHash: string };

/**
 * INSERT … ON CONFLICT (key) DO NOTHING into idempotency_keys (status
 * 'in_progress'). If a row was inserted → `{ state: 'fresh' }` (first call). If
 * NOT inserted, SELECT the existing row and branch (G-15 step 3):
 *   - request_hash mismatch        → `conflict_hash` (→ 409 different request)
 *   - status='completed'           → `replay` (return stored response, no apply)
 *   - status='in_progress'         → `in_progress` (→ 409/425 concurrent)
 */
export async function beginIdempotent(handle: DbHandle, args: BeginArgs): Promise<BeginResult> {
  const { key, scope, requestHash } = args;
  const inserted = await handle
    .insert(idempotencyKeys)
    .values({ key, scope, requestHash, status: 'in_progress' })
    .onConflictDoNothing({ target: idempotencyKeys.key })
    .returning({ key: idempotencyKeys.key });

  if (inserted.length === 1) {
    return { state: 'fresh' };
  }

  const [existing] = await handle
    .select()
    .from(idempotencyKeys)
    .where(eq(idempotencyKeys.key, key))
    .limit(1);
  if (!existing) {
    // Extremely rare: the conflicting row was swept between insert and select.
    // Treat as fresh-retry-safe in_progress so the caller short-circuits.
    return { state: 'in_progress' };
  }
  if (existing.requestHash !== requestHash) {
    return { state: 'conflict_hash' };
  }
  if (existing.status === 'completed') {
    return {
      state: 'replay',
      responseJson: existing.responseJson,
      statusCode: existing.statusCode ?? 200,
    };
  }
  return { state: 'in_progress' };
}

export type CompleteArgs = { key: string; responseJson: unknown; statusCode: number };

/**
 * Finalize the key: UPDATE status='completed', store the response + status code.
 * Called at the END of the same transaction, before COMMIT.
 */
export async function completeIdempotent(handle: DbHandle, args: CompleteArgs): Promise<void> {
  const { key, responseJson, statusCode } = args;
  await handle
    .update(idempotencyKeys)
    .set({
      status: 'completed',
      // jsonb column — pass the object straight through.
      responseJson: responseJson as never,
      statusCode,
    })
    .where(eq(idempotencyKeys.key, key));
}
