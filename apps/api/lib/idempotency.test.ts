import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { idempotencyKeys } from '@payrollinc/database/schema';
import { sql } from 'drizzle-orm';
import { db } from '../db';
import { beginIdempotent, canonicalRequestHash, completeIdempotent } from './idempotency';

/**
 * payroll-nat TDD — idempotency primitive (G-15 state machine) over a real tx.
 *
 * `canonicalRequestHash` is a stable-key-order sha256 used to detect "same key,
 * different request". `beginIdempotent` is the INSERT...ON CONFLICT DO NOTHING
 * branch (fresh / replay / conflict_hash / in_progress). `completeIdempotent`
 * finalizes the stored response.
 */

const SCOPE = 'sync_to_payments';

async function clearKeys() {
  await db.execute(sql`DELETE FROM idempotency_keys`);
}
beforeEach(clearKeys);
afterEach(clearKeys);

describe('canonicalRequestHash', () => {
  test('A1: stable key order → identical hash', () => {
    const a = canonicalRequestHash({ method: 'POST', path: '/x', clientId: 'c', month: '2026-06' });
    const b = canonicalRequestHash({ month: '2026-06', clientId: 'c', path: '/x', method: 'POST' });
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });
  test('A2: differs on month', () => {
    const a = canonicalRequestHash({ method: 'POST', path: '/x', clientId: 'c', month: '2026-06' });
    const b = canonicalRequestHash({ method: 'POST', path: '/x', clientId: 'c', month: '2026-07' });
    expect(a).not.toBe(b);
  });
  test('A3: differs on clientId / path / method', () => {
    const base = { method: 'POST', path: '/x', clientId: 'c', month: '2026-06' };
    const h = canonicalRequestHash(base);
    expect(canonicalRequestHash({ ...base, clientId: 'd' })).not.toBe(h);
    expect(canonicalRequestHash({ ...base, path: '/y' })).not.toBe(h);
    expect(canonicalRequestHash({ ...base, method: 'GET' })).not.toBe(h);
  });
});

describe('beginIdempotent / completeIdempotent', () => {
  const KEY = 'k-1';
  const HASH = 'hash-aaa';

  test('A4: fresh insert', async () => {
    const res = await db.transaction((tx) =>
      beginIdempotent(tx, { key: KEY, scope: SCOPE, requestHash: HASH })
    );
    expect(res.state).toBe('fresh');
    const [row] = await db.select().from(idempotencyKeys);
    expect(row.status).toBe('in_progress');
    expect(row.scope).toBe(SCOPE);
    expect(row.requestHash).toBe(HASH);
  });

  test('A6: conflict_hash when same key, different hash', async () => {
    await db.transaction((tx) =>
      beginIdempotent(tx, { key: KEY, scope: SCOPE, requestHash: HASH })
    );
    const res = await db.transaction((tx) =>
      beginIdempotent(tx, { key: KEY, scope: SCOPE, requestHash: 'different' })
    );
    expect(res.state).toBe('conflict_hash');
  });

  test('A7: in_progress when same key, same hash, still in_progress', async () => {
    await db.transaction((tx) =>
      beginIdempotent(tx, { key: KEY, scope: SCOPE, requestHash: HASH })
    );
    const res = await db.transaction((tx) =>
      beginIdempotent(tx, { key: KEY, scope: SCOPE, requestHash: HASH })
    );
    expect(res.state).toBe('in_progress');
  });

  test('A8/A5: complete finalizes; subsequent begin → replay with stored response', async () => {
    await db.transaction(async (tx) => {
      await beginIdempotent(tx, { key: KEY, scope: SCOPE, requestHash: HASH });
      await completeIdempotent(tx, {
        key: KEY,
        responseJson: { created: 2, updated: 0, skipped: 0, errors: [] },
        statusCode: 200,
      });
    });
    const res = await db.transaction((tx) =>
      beginIdempotent(tx, { key: KEY, scope: SCOPE, requestHash: HASH })
    );
    expect(res.state).toBe('replay');
    if (res.state === 'replay') {
      expect(res.statusCode).toBe(200);
      expect(res.responseJson).toEqual({ created: 2, updated: 0, skipped: 0, errors: [] });
    }
  });
});
