import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { docTasks, monthlyEntries } from '@payrollinc/database/schema';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import {
  type GraphIds,
  type SeededUsers,
  seedDocTask,
  seedEntry,
  seedGraph,
  seedUsers,
  truncatePayments,
} from './__fixtures__/payments-fixtures';
import { changeEntryStatus } from './changeStatus';

/**
 * payroll-icw section B — the auto-create side-effect wired into eg8's E11
 * (`payment_ready → paid`) success path, atomically (same txn). RUB → one
 * doc_task; non-RUB → none. E12 reset leaves edo_signed untouched (INV-26).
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

/** A fully-unblocked RUB graph (contractor + performer + EDO disabled). */
async function rubUnblocked(): Promise<GraphIds> {
  return seedGraph({
    curatorUserId: users.curator,
    payoutCurrency: 'RUB',
    rateCurrency: 'RUB',
    withContractor: true,
    withPerformer: true,
    edoEnabled: false,
  });
}

async function tasksFor(month: string, devId: string) {
  return db
    .select()
    .from(docTasks)
    .where(and(eq(docTasks.month, month), eq(docTasks.devId, devId)));
}

describe('changeEntryStatus E11 auto-create (icw)', () => {
  test('B7: E11 RUB → paid AND a doc_task created atomically', async () => {
    const g = await rubUnblocked();
    const id = await seedEntry({
      curatorUserId: users.curator,
      graph: g,
      month: MONTH,
      status: 'payment_ready',
    });
    const row = await changeEntryStatus(db, {
      entryId: id,
      from: 'payment_ready',
      to: 'paid',
      expectedVersion: 1,
      role: 'fd',
      userId: users.fd,
    });
    expect(row.paymentStatus).toBe('paid');

    const rows = await tasksFor(MONTH, g.devId);
    expect(rows.length).toBe(1);
    expect(rows[0].status).toBe('pending');
    expect(rows[0].docReady).toBe('not_ready');
    expect(rows[0].curatorUserId).toBe(users.curator);
  });

  test('B8: E11 non-RUB → paid, NO doc_task', async () => {
    const g = await seedGraph({
      curatorUserId: users.curator,
      payoutCurrency: 'USD',
      rateCurrency: 'USD',
      withContractor: true,
      withPerformer: true,
      edoEnabled: false,
    });
    const id = await seedEntry({
      curatorUserId: users.curator,
      graph: g,
      month: MONTH,
      status: 'payment_ready',
    });
    const row = await changeEntryStatus(db, {
      entryId: id,
      from: 'payment_ready',
      to: 'paid',
      expectedVersion: 1,
      role: 'fd',
      userId: users.fd,
    });
    expect(row.paymentStatus).toBe('paid');
    expect((await tasksFor(MONTH, g.devId)).length).toBe(0);
  });

  test('B9: E11 RUB re-pay is idempotent (one doc_task) when re-driven', async () => {
    // Drive paid, roll back to payment_ready (E12), then pay again — still one row.
    const g = await rubUnblocked();
    const id = await seedEntry({
      curatorUserId: users.curator,
      graph: g,
      month: MONTH,
      status: 'payment_ready',
    });
    let row = await changeEntryStatus(db, {
      entryId: id,
      from: 'payment_ready',
      to: 'paid',
      expectedVersion: 1,
      role: 'fd',
      userId: users.fd,
    });
    // E12 rollback (does not delete the doc_task; resets status only)
    row = await changeEntryStatus(db, {
      entryId: id,
      from: 'paid',
      to: 'payment_ready',
      expectedVersion: row.version,
      role: 'fd',
      userId: users.fd,
    });
    // Re-pay
    row = await changeEntryStatus(db, {
      entryId: id,
      from: 'payment_ready',
      to: 'paid',
      expectedVersion: row.version,
      role: 'fd',
      userId: users.fd,
    });
    expect(row.paymentStatus).toBe('paid');
    expect((await tasksFor(MONTH, g.devId)).length).toBe(1);
  });

  test('B10: E12 paid→payment_ready resets status→pending, leaves edo_signed (INV-26)', async () => {
    const g = await rubUnblocked();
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
      edoSigned: true,
      edoSignedAt: '2026-06-15',
    });
    await changeEntryStatus(db, {
      entryId: id,
      from: 'paid',
      to: 'payment_ready',
      expectedVersion: 1,
      role: 'fd',
      userId: users.fd,
    });
    const [dt] = await tasksFor(MONTH, g.devId);
    expect(dt.status).toBe('pending');
    expect(dt.edoSigned).toBe(true); // untouched
    expect(dt.edoSignedAt).toBe('2026-06-15'); // untouched
  });
});
