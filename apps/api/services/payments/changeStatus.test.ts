import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { docTasks, monthlyEntries } from '@payrollinc/database/schema';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { ConflictError, ValidationError } from '../../lib/errors';
import {
  type GraphIds,
  type SeededUsers,
  seedDocTask,
  seedEntry,
  seedGraph,
  seedRates,
  seedUsers,
  truncatePayments,
} from './__fixtures__/payments-fixtures';
import { changeEntryStatus } from './changeStatus';

/**
 * payroll-eg8 TDD — changeEntryStatus per E-row: rates guard (E1), blocked_reason
 * guard (E6/E9/E11), side effects (E5 clear_defer, E12 reset doc_tasks INV-26),
 * compound-guard 409 (INV-14). Defer (E3/E4/E7) is validated here but its
 * guard+write live in 3xp — not exercised in this file's set.
 */

const MONTH = '2026-06-01';
let users: SeededUsers;

beforeAll(async () => {
  users = await seedUsers();
});
afterAll(async () => {
  await truncatePayments();
  await users.cleanup();
});
beforeEach(async () => {
  await truncatePayments();
});

async function loadEntry(id: string) {
  const [row] = await db.select().from(monthlyEntries).where(eq(monthlyEntries.id, id));
  return row;
}

async function readyRates() {
  await seedRates({ month: MONTH, workDays: 20, currencies: { USD: { rate: '90' } } });
}

/** A fully-unblocked FD entry (contractor + performer + EDO disabled). */
async function unblockedGraph(): Promise<GraphIds> {
  return seedGraph({
    curatorUserId: users.curator,
    withContractor: true,
    withPerformer: true,
    edoEnabled: false,
  });
}

// ---- D. per-transition behavior -------------------------------------------

describe('changeEntryStatus', () => {
  test('D18: E1 blocked when !is_rates_ready → 422 + missing; entry unchanged', async () => {
    const g = await seedGraph({ curatorUserId: users.curator }); // no rates
    const id = await seedEntry({ curatorUserId: users.curator, graph: g, month: MONTH });
    let err: unknown;
    try {
      await changeEntryStatus(db, {
        entryId: id,
        from: 'not_ready',
        to: 'ready',
        expectedVersion: 1,
        role: 'curator',
        userId: users.curator,
      });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ValidationError);
    expect((err as ValidationError).details).toBeDefined();
    const after = await loadEntry(id);
    expect(after.paymentStatus).toBe('not_ready');
    expect(after.version).toBe(1);
  });

  test('D19: E1 succeeds when rates ready → ready, version+1, audit', async () => {
    await readyRates();
    const g = await seedGraph({
      curatorUserId: users.curator,
      rateCurrency: 'USD',
      payoutCurrency: 'USD',
    });
    const id = await seedEntry({ curatorUserId: users.curator, graph: g, month: MONTH });
    const row = await changeEntryStatus(db, {
      entryId: id,
      from: 'not_ready',
      to: 'ready',
      expectedVersion: 1,
      role: 'curator',
      userId: users.curator,
    });
    expect(row.paymentStatus).toBe('ready');
    expect(row.version).toBe(2);
    expect(row.updatedBy).toBe(users.curator);
  });

  test('D21: E2 ready→not_ready always allowed (curator)', async () => {
    const g = await seedGraph({ curatorUserId: users.curator });
    const id = await seedEntry({
      curatorUserId: users.curator,
      graph: g,
      month: MONTH,
      status: 'ready',
    });
    const row = await changeEntryStatus(db, {
      entryId: id,
      from: 'ready',
      to: 'not_ready',
      expectedVersion: 1,
      role: 'curator',
      userId: users.curator,
    });
    expect(row.paymentStatus).toBe('not_ready');
    expect(row.version).toBe(2);
  });

  test('D22: E6 blocked while blocked_reason≠null → 422; then satisfied → success', async () => {
    const g = await seedGraph({ curatorUserId: users.curator, withPerformer: true });
    // Missing performer on the ENTRY → blocked
    const id = await seedEntry({
      curatorUserId: users.curator,
      graph: g,
      month: MONTH,
      status: 'ready',
      withPerformer: false,
    });
    let err: unknown;
    try {
      await changeEntryStatus(db, {
        entryId: id,
        from: 'ready',
        to: 'payment_ready',
        expectedVersion: 1,
        role: 'fd',
        userId: users.fd,
      });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ValidationError);
    expect((err as ValidationError).message).toBe('Не выбран получатель');
    expect((await loadEntry(id)).paymentStatus).toBe('ready');

    // satisfy: set the performer on the entry
    await db
      .update(monthlyEntries)
      .set({ performerId: g.performerId })
      .where(eq(monthlyEntries.id, id));
    const row = await changeEntryStatus(db, {
      entryId: id,
      from: 'ready',
      to: 'payment_ready',
      expectedVersion: 1,
      role: 'fd',
      userId: users.fd,
    });
    expect(row.paymentStatus).toBe('payment_ready');
  });

  test('D23: E9 deferred→payment_ready runs blocked_reason guard', async () => {
    const g = await unblockedGraph();
    const id = await seedEntry({
      curatorUserId: users.curator,
      graph: g,
      month: MONTH,
      status: 'deferred',
    });
    const row = await changeEntryStatus(db, {
      entryId: id,
      from: 'deferred',
      to: 'payment_ready',
      expectedVersion: 1,
      role: 'fd',
      userId: users.fd,
    });
    expect(row.paymentStatus).toBe('payment_ready');
  });

  test('D24: E11 payment_ready→paid re-checks blocked_reason', async () => {
    const blocked = await seedGraph({ curatorUserId: users.curator, withContractor: false });
    const id = await seedEntry({
      curatorUserId: users.curator,
      graph: blocked,
      month: MONTH,
      status: 'payment_ready',
    });
    let err: unknown;
    try {
      await changeEntryStatus(db, {
        entryId: id,
        from: 'payment_ready',
        to: 'paid',
        expectedVersion: 1,
        role: 'fd',
        userId: users.fd,
      });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ValidationError);

    const ok = await unblockedGraph();
    const id2 = await seedEntry({
      curatorUserId: users.curator,
      graph: ok,
      month: MONTH,
      status: 'payment_ready',
    });
    const row = await changeEntryStatus(db, {
      entryId: id2,
      from: 'payment_ready',
      to: 'paid',
      expectedVersion: 1,
      role: 'fd',
      userId: users.fd,
    });
    expect(row.paymentStatus).toBe('paid');
  });

  test('D25: E8 deferred→ready (FD) succeeds, no guard', async () => {
    const g = await seedGraph({ curatorUserId: users.curator });
    const id = await seedEntry({
      curatorUserId: users.curator,
      graph: g,
      month: MONTH,
      status: 'deferred',
    });
    const row = await changeEntryStatus(db, {
      entryId: id,
      from: 'deferred',
      to: 'ready',
      expectedVersion: 1,
      role: 'fd',
      userId: users.fd,
    });
    expect(row.paymentStatus).toBe('ready');
    expect(row.version).toBe(2);
  });

  test('D26: E10 payment_ready→ready (FD rollback) succeeds, no guard', async () => {
    const g = await seedGraph({ curatorUserId: users.curator });
    const id = await seedEntry({
      curatorUserId: users.curator,
      graph: g,
      month: MONTH,
      status: 'payment_ready',
    });
    const row = await changeEntryStatus(db, {
      entryId: id,
      from: 'payment_ready',
      to: 'ready',
      expectedVersion: 1,
      role: 'fd',
      userId: users.fd,
    });
    expect(row.paymentStatus).toBe('ready');
  });

  test('D27: E5 deferred→not_ready clears deferred_to_month', async () => {
    const g = await seedGraph({ curatorUserId: users.curator });
    const id = await seedEntry({
      curatorUserId: users.curator,
      graph: g,
      month: MONTH,
      status: 'deferred',
      deferredToMonth: '2026-07-01',
    });
    const row = await changeEntryStatus(db, {
      entryId: id,
      from: 'deferred',
      to: 'not_ready',
      expectedVersion: 1,
      role: 'curator',
      userId: users.curator,
    });
    expect(row.paymentStatus).toBe('not_ready');
    expect(row.deferredToMonth).toBeNull();
  });

  test('D28: E12 paid→payment_ready resets linked doc_tasks→pending (INV-26)', async () => {
    const g = await unblockedGraph();
    const id = await seedEntry({
      curatorUserId: users.curator,
      graph: g,
      month: MONTH,
      status: 'paid',
    });
    await seedDocTask({
      curatorUserId: users.curator,
      devId: g.devId,
      month: MONTH,
      status: 'done',
    });
    // a doc_task for a DIFFERENT dev/month must be untouched
    const gOther = await seedGraph({ curatorUserId: users.curator });
    await seedDocTask({
      curatorUserId: users.curator,
      devId: gOther.devId,
      month: '2026-07-01',
      status: 'done',
    });

    const row = await changeEntryStatus(db, {
      entryId: id,
      from: 'paid',
      to: 'payment_ready',
      expectedVersion: 1,
      role: 'fd',
      userId: users.fd,
    });
    expect(row.paymentStatus).toBe('payment_ready');

    const [dt] = await db
      .select()
      .from(docTasks)
      .where(and(eq(docTasks.month, MONTH), eq(docTasks.devId, g.devId)));
    expect(dt.status).toBe('pending');
    const [dtOther] = await db
      .select()
      .from(docTasks)
      .where(and(eq(docTasks.month, '2026-07-01'), eq(docTasks.devId, gOther.devId)));
    expect(dtOther.status).toBe('done'); // untouched
  });

  test('D29: invalid transition (not in matrix) → 422 before any write', async () => {
    const g = await seedGraph({ curatorUserId: users.curator });
    const id = await seedEntry({ curatorUserId: users.curator, graph: g, month: MONTH });
    let err: unknown;
    try {
      await changeEntryStatus(db, {
        entryId: id,
        from: 'not_ready',
        to: 'payment_ready',
        expectedVersion: 1,
        role: 'fd',
        userId: users.fd,
      });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ValidationError);
    expect((await loadEntry(id)).paymentStatus).toBe('not_ready');
  });
});

// ---- E. compound-guard (INV-14) -------------------------------------------

describe('compound-guard', () => {
  test('E30: stale version → 409 + current_state, no partial write', async () => {
    await readyRates();
    const g = await seedGraph({
      curatorUserId: users.curator,
      rateCurrency: 'USD',
      payoutCurrency: 'USD',
    });
    const id = await seedEntry({ curatorUserId: users.curator, graph: g, month: MONTH });
    let err: unknown;
    try {
      await changeEntryStatus(db, {
        entryId: id,
        from: 'not_ready',
        to: 'ready',
        expectedVersion: 99,
        role: 'curator',
        userId: users.curator,
      });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ConflictError);
    expect((err as ConflictError).status).toBe(409);
    expect((await loadEntry(id)).paymentStatus).toBe('not_ready');
  });

  test('E31: concurrent double-apply: second is 409', async () => {
    await readyRates();
    const g = await seedGraph({
      curatorUserId: users.curator,
      rateCurrency: 'USD',
      payoutCurrency: 'USD',
    });
    const id = await seedEntry({ curatorUserId: users.curator, graph: g, month: MONTH });
    await changeEntryStatus(db, {
      entryId: id,
      from: 'not_ready',
      to: 'ready',
      expectedVersion: 1,
      role: 'curator',
      userId: users.curator,
    });
    let err: unknown;
    try {
      await changeEntryStatus(db, {
        entryId: id,
        from: 'not_ready',
        to: 'ready',
        expectedVersion: 1,
        role: 'curator',
        userId: users.curator,
      });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ConflictError);
  });

  test('E32: guard runs BEFORE compound-guard (422 wins over stale 409)', async () => {
    const g = await seedGraph({ curatorUserId: users.curator }); // no rates → guard fails
    const id = await seedEntry({ curatorUserId: users.curator, graph: g, month: MONTH });
    let err: unknown;
    try {
      await changeEntryStatus(db, {
        entryId: id,
        from: 'not_ready',
        to: 'ready',
        expectedVersion: 99, // also stale
        role: 'curator',
        userId: users.curator,
      });
    } catch (e) {
      err = e;
    }
    // guard checked first → 422, not 409
    expect(err).toBeInstanceOf(ValidationError);
  });
});
