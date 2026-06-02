import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { monthlyEntries } from '@payrollinc/database/schema';
import { eq } from 'drizzle-orm';
import { db } from '../../db';
import { ValidationError } from '../../lib/errors';
import { signEdo } from '../doc-tasks/signEdo';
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
import { blockedEdoUnsigned, getBlockedReason } from './guards';

/**
 * payroll-58y section C — the «ЭДО не подписано» block (eg8's getBlockedReason)
 * released by edo_signed=true. edo_enabled performer + unsigned doc_task blocks
 * FD payment_ready/paid; signing releases it. edo_enabled=false never blocks.
 * The block keys off the (month, curator_user_id, dev_id) doc_task.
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

async function edoGraph(edoEnabled: boolean): Promise<GraphIds> {
  return seedGraph({
    curatorUserId: users.curator,
    payoutCurrency: 'RUB',
    rateCurrency: 'RUB',
    withContractor: true,
    withPerformer: true,
    edoEnabled,
  });
}

async function loadEntry(id: string) {
  const [row] = await db.select().from(monthlyEntries).where(eq(monthlyEntries.id, id));
  return row;
}

describe('EDO block / release (58y section C)', () => {
  test('C14: edo_enabled + unsigned → FD payment_ready blocked', async () => {
    const g = await edoGraph(true);
    await seedDocTask({
      curatorUserId: users.curator,
      devId: g.devId,
      month: MONTH,
      status: 'pending',
      edoSigned: false,
    });
    const id = await seedEntry({
      curatorUserId: users.curator,
      graph: g,
      month: MONTH,
      status: 'ready',
    });
    const entry = await loadEntry(id);
    expect(await getBlockedReason(db, entry)).toBe(blockedEdoUnsigned);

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
    expect((err as ValidationError).message).toBe(blockedEdoUnsigned);
  });

  test('C15: edo_enabled + unsigned → paid (E11) blocked', async () => {
    const g = await edoGraph(true);
    await seedDocTask({
      curatorUserId: users.curator,
      devId: g.devId,
      month: MONTH,
      status: 'done',
      edoSigned: false,
    });
    const id = await seedEntry({
      curatorUserId: users.curator,
      graph: g,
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
    expect((err as ValidationError).message).toBe(blockedEdoUnsigned);
  });

  test('C16: after sign-edo → FD payment_ready no longer blocked', async () => {
    const g = await edoGraph(true);
    const dtId = await seedDocTask({
      curatorUserId: users.curator,
      devId: g.devId,
      month: MONTH,
      status: 'done',
      edoSigned: false,
    });
    await signEdo(db, { docTaskId: dtId, expectedVersion: 1, userId: users.fd });

    const id = await seedEntry({
      curatorUserId: users.curator,
      graph: g,
      month: MONTH,
      status: 'ready',
    });
    const entry = await loadEntry(id);
    expect(await getBlockedReason(db, entry)).toBeNull();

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

  test('C17: edo_enabled=false → never blocked regardless of edo_signed', async () => {
    const g = await edoGraph(false);
    await seedDocTask({
      curatorUserId: users.curator,
      devId: g.devId,
      month: MONTH,
      status: 'pending',
      edoSigned: false,
    });
    const id = await seedEntry({
      curatorUserId: users.curator,
      graph: g,
      month: MONTH,
      status: 'ready',
    });
    const entry = await loadEntry(id);
    expect(await getBlockedReason(db, entry)).toBeNull();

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

  test('C18: block keys off the right doc_task triple (negative wiring)', async () => {
    // Sign a DIFFERENT triple's task → the entry stays blocked.
    const g = await edoGraph(true);
    // entry's own triple is unsigned
    await seedDocTask({
      curatorUserId: users.curator,
      devId: g.devId,
      month: MONTH,
      status: 'done',
      edoSigned: false,
    });
    // a different dev's doc_task, signed — must NOT release the entry
    const gOther = await edoGraph(true);
    const dtOther = await seedDocTask({
      curatorUserId: users.curator,
      devId: gOther.devId,
      month: MONTH,
      status: 'done',
      edoSigned: false,
    });
    await signEdo(db, { docTaskId: dtOther, expectedVersion: 1, userId: users.fd });

    const id = await seedEntry({
      curatorUserId: users.curator,
      graph: g,
      month: MONTH,
      status: 'ready',
    });
    const entry = await loadEntry(id);
    expect(await getBlockedReason(db, entry)).toBe(blockedEdoUnsigned);
  });
});
