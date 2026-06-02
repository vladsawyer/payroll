import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { env } from '@payrollinc/config';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/bun-sql';
import { date, integer, pgTable, text } from 'drizzle-orm/pg-core';
import { compoundGuardUpdate } from './guards';
import { anySplitExists, hasReadyOrPaidSplit, withMonthDevLock } from './tx';

const hasDb = Boolean(env.DATABASE_URL);

// Minimal mirrors of monthly_entries / payment_splits carrying the columns the
// lock wrapper touches: month (date), dev_id, status, version. Avoids FK-heavy
// seeding of the real masters while exercising the SAME FOR UPDATE serialisation.
const meTest = pgTable('me_lock_test', {
  id: text('id').primaryKey(),
  month: date('month').notNull(),
  devId: text('dev_id').notNull(),
  status: text('status').notNull(),
  version: integer('version').notNull().default(1),
  updatedAt: text('updated_at'),
  updatedBy: text('updated_by'),
});
const psTest = pgTable('ps_lock_test', {
  id: text('id').primaryKey(),
  month: date('month').notNull(),
  devId: text('dev_id').notNull(),
  status: text('status').notNull(),
  version: integer('version').notNull().default(1),
  updatedAt: text('updated_at'),
  updatedBy: text('updated_by'),
});

const MONTH = '2026-06-01';
const DEV = 'dev-1';

describe.skipIf(!hasDb)('withMonthDevLock + lock-aware predicates', () => {
  const db = drizzle(env.DATABASE_URL);
  const tables = { monthlyEntries: meTest, paymentSplits: psTest };

  beforeAll(async () => {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS me_lock_test (
        id text PRIMARY KEY, month date NOT NULL, dev_id text NOT NULL,
        status text NOT NULL, version integer NOT NULL DEFAULT 1,
        updated_at timestamptz, updated_by text)`);
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS ps_lock_test (
        id text PRIMARY KEY, month date NOT NULL, dev_id text NOT NULL,
        status text NOT NULL, version integer NOT NULL DEFAULT 1,
        updated_at timestamptz, updated_by text)`);
  });

  afterAll(async () => {
    await db.execute(sql`DROP TABLE IF EXISTS me_lock_test`);
    await db.execute(sql`DROP TABLE IF EXISTS ps_lock_test`);
  });

  beforeEach(async () => {
    await db.execute(sql`TRUNCATE me_lock_test`);
    await db.execute(sql`TRUNCATE ps_lock_test`);
  });

  async function seedEntry(id: string, status: string) {
    await db.execute(
      sql`INSERT INTO me_lock_test (id, month, dev_id, status) VALUES (${id}, ${MONTH}, ${DEV}, ${status})`
    );
  }
  async function seedSplit(id: string, status: string) {
    await db.execute(
      sql`INSERT INTO ps_lock_test (id, month, dev_id, status) VALUES (${id}, ${MONTH}, ${DEV}, ${status})`
    );
  }
  async function readEntry(id: string) {
    const r = await db.execute(sql`SELECT * FROM me_lock_test WHERE id = ${id}`);
    return (r as unknown as Array<Record<string, unknown>>)[0];
  }

  // A. Wrapper basics
  it('1. runs work exactly once and returns its value (generic passthrough)', async () => {
    await seedEntry('e1', 'pending');
    let calls = 0;
    const out = await withMonthDevLock(db, { month: MONTH, devId: DEV, tables }, async () => {
      calls += 1;
      return 42;
    });
    expect(calls).toBe(1);
    expect(out).toBe(42);
  });

  it('2. callback receives the locked { entries, splits } rows', async () => {
    await seedEntry('e1', 'pending');
    await seedSplit('s1', 'not_ready');
    const seen = await withMonthDevLock(
      db,
      { month: MONTH, devId: DEV, tables },
      async (_tx, locked) => locked
    );
    expect(seen.entries.map((r) => r.id)).toContain('e1');
    expect(seen.splits.map((r) => r.id)).toContain('s1');
  });

  // B. Rollback on error
  it('3. write then throw → full rollback (no partial write)', async () => {
    await seedEntry('e1', 'pending');
    let threw = false;
    try {
      await withMonthDevLock(db, { month: MONTH, devId: DEV, tables }, async (tx) => {
        await compoundGuardUpdate(
          tx,
          meTest,
          {
            id: 'e1',
            expectedFrom: 'pending',
            expectedVersion: 1,
            statusColumn: meTest.status,
            set: { status: 'deferred' },
          },
          'u1'
        );
        throw new Error('rollback sentinel');
      });
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
    const after = await readEntry('e1');
    expect(after.status).toBe('pending');
    expect(after.version).toBe(1);
  });

  it('4. error before any write rolls back cleanly (no lock leak — next lock proceeds)', async () => {
    await seedEntry('e1', 'pending');
    await expect(
      withMonthDevLock(db, { month: MONTH, devId: DEV, tables }, async () => {
        throw new Error('early');
      })
    ).rejects.toThrow('early');
    // Subsequent lock on the same key must not block.
    const ok = await withMonthDevLock(
      db,
      { month: MONTH, devId: DEV, tables },
      async () => 'proceeded'
    );
    expect(ok).toBe('proceeded');
  });

  // C. Defer-vs-split race — exactly one winner (TOCTOU)
  it('5. concurrent defer vs split-create: exactly one effect wins', async () => {
    await seedEntry('e1', 'pending'); // defer allowed (no ready/paid split)
    const dbB = drizzle(env.DATABASE_URL);

    // Txn A: re-check no ready/paid split, then defer the entry.
    const deferTxn = (handle: typeof db) =>
      withMonthDevLock(handle, { month: MONTH, devId: DEV, tables }, async (tx) => {
        if (await hasReadyOrPaidSplit(tx, MONTH, DEV, psTest)) {
          throw new Error('cannot defer: ready/paid split exists');
        }
        await compoundGuardUpdate(
          tx,
          meTest,
          {
            id: 'e1',
            expectedFrom: 'pending',
            expectedVersion: 1,
            statusColumn: meTest.status,
            set: { status: 'deferred' },
          },
          'u1'
        );
        return 'deferred';
      }).then(
        (v) => v,
        (e) => e as Error
      );

    // Txn B: create a payment_ready split, but only if the entry is not deferred.
    const splitTxn = (handle: typeof db) =>
      withMonthDevLock(handle, { month: MONTH, devId: DEV, tables }, async (tx, locked) => {
        const entry = locked.entries.find((r) => r.id === 'e1');
        if (entry?.status === 'deferred') {
          throw new Error('cannot create split: entry deferred');
        }
        await tx.execute(
          sql`INSERT INTO ps_lock_test (id, month, dev_id, status) VALUES ('s-new', ${MONTH}, ${DEV}, 'payment_ready')`
        );
        return 'split-created';
      }).then(
        (v) => v,
        (e) => e as Error
      );

    const [a, b] = await Promise.all([deferTxn(db), splitTxn(dbB)]);
    const results = [a, b];
    const winners = results.filter((r) => r === 'deferred' || r === 'split-created');
    const losers = results.filter((r) => r instanceof Error);
    // Exactly one side committed its intended effect; the loser saw the
    // winner's state under the lock and rejected (never both).
    expect(winners.length).toBe(1);
    expect(losers.length).toBe(1);

    const entry = await readEntry('e1');
    const splitCount = (
      (await db.execute(
        sql`SELECT count(*)::int n FROM ps_lock_test WHERE id='s-new'`
      )) as unknown as Array<{ n: number }>
    )[0].n;
    // Never both: entry deferred AND a payment_ready split present.
    expect(entry.status === 'deferred' && splitCount === 1).toBe(false);
  });

  // D. Lock ordering / no deadlock
  it('7. two locks on same key from two connections complete without deadlock', async () => {
    await seedEntry('e1', 'pending');
    const dbB = drizzle(env.DATABASE_URL);
    const touch = (handle: typeof db, tag: string) =>
      withMonthDevLock(handle, { month: MONTH, devId: DEV, tables }, async (tx) => {
        // Touch both aggregates inside the lock.
        await tx.execute(sql`SELECT 1 FROM me_lock_test WHERE id='e1'`);
        await tx.execute(sql`SELECT 1 FROM ps_lock_test WHERE dev_id=${DEV}`);
        return tag;
      });
    const [r1, r2] = await Promise.all([touch(db, 'a'), touch(dbB, 'b')]);
    expect([r1, r2].sort()).toEqual(['a', 'b']);
  });

  // E. Lock-aware predicates
  it('8. hasReadyOrPaidSplit: false with only pending, true once payment_ready exists', async () => {
    await seedSplit('s1', 'not_ready');
    const before = await withMonthDevLock(db, { month: MONTH, devId: DEV, tables }, async (tx) =>
      hasReadyOrPaidSplit(tx, MONTH, DEV, psTest)
    );
    expect(before).toBe(false);
    await seedSplit('s2', 'payment_ready');
    const after = await withMonthDevLock(db, { month: MONTH, devId: DEV, tables }, async (tx) =>
      hasReadyOrPaidSplit(tx, MONTH, DEV, psTest)
    );
    expect(after).toBe(true);
  });

  it('9. anySplitExists: false with none, true with ≥1 split for the key', async () => {
    const none = await withMonthDevLock(db, { month: MONTH, devId: DEV, tables }, async (tx) =>
      anySplitExists(tx, MONTH, DEV, psTest)
    );
    expect(none).toBe(false);
    await seedSplit('s1', 'not_ready');
    const some = await withMonthDevLock(db, { month: MONTH, devId: DEV, tables }, async (tx) =>
      anySplitExists(tx, MONTH, DEV, psTest)
    );
    expect(some).toBe(true);
  });
});
