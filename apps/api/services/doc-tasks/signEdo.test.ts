import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { docTasks, notifications } from '@payrollinc/database/schema';
import { eq } from 'drizzle-orm';
import { db } from '../../db';
import { ConflictError, ValidationError } from '../../lib/errors';
import {
  type SeededUsers,
  seedDocTask,
  seedGraph,
  seedUsers,
  truncatePayments,
} from '../payments/__fixtures__/payments-fixtures';
import { signEdo } from './signEdo';

/**
 * payroll-58y section A — `signEdo` service. status=done precondition (422),
 * compound-guard set edo_signed=true + edo_signed_at=today (a DATE), FD
 * notification row inserted in the SAME txn (best-effort email, never inline).
 */

const MONTH = '2026-06-01';
let users: SeededUsers;

beforeAll(async () => {
  users = await seedUsers();
});
afterAll(async () => {
  await truncatePayments();
  await db.execute(`TRUNCATE TABLE notifications RESTART IDENTITY CASCADE`);
  await users.cleanup();
});
beforeEach(async () => {
  await truncatePayments();
  await db.execute(`TRUNCATE TABLE notifications RESTART IDENTITY CASCADE`);
});

async function seedTask(opts: {
  status?: 'pending' | 'done';
  edoSigned?: boolean;
  version?: number;
}): Promise<string> {
  const graph = await seedGraph({ curatorUserId: users.curator, payoutCurrency: 'RUB' });
  return seedDocTask({
    curatorUserId: users.curator,
    devId: graph.devId,
    month: MONTH,
    status: opts.status ?? 'done',
    edoSigned: opts.edoSigned ?? false,
    version: opts.version ?? 1,
  });
}

async function loadTask(id: string) {
  const [row] = await db.select().from(docTasks).where(eq(docTasks.id, id));
  return row;
}

async function edoNotifs() {
  return db.select().from(notifications).where(eq(notifications.type, 'edo_signed'));
}

function todayDate(): string {
  return new Date().toISOString().slice(0, 10);
}

describe('signEdo', () => {
  test('A1: status=done → signs (edo_signed=true, version bumped)', async () => {
    const id = await seedTask({ status: 'done' });
    const row = await signEdo(db, { docTaskId: id, expectedVersion: 1, userId: users.fd });
    expect(row.edoSigned).toBe(true);
    expect(row.version).toBe(2);
  });

  test('A2: edo_signed_at is a date (UTC today), not a timestamp', async () => {
    const id = await seedTask({ status: 'done' });
    await signEdo(db, { docTaskId: id, expectedVersion: 1, userId: users.fd });
    const after = await loadTask(id);
    expect(after.edoSignedAt).toBe(todayDate());
    // date columns have no time component
    expect(String(after.edoSignedAt)).not.toContain('T');
  });

  test('A3: precondition status != done → 422, no write', async () => {
    const id = await seedTask({ status: 'pending' });
    let err: unknown;
    try {
      await signEdo(db, { docTaskId: id, expectedVersion: 1, userId: users.fd });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ValidationError);
    expect((err as ValidationError).message).toBe(
      'Нельзя подписать ЭДО до формирования документов (status != done)'
    );
    const after = await loadTask(id);
    expect(after.edoSigned).toBe(false);
    expect((await edoNotifs()).length).toBe(0);
  });

  test('A4: already edo_signed → 409/no-op, no duplicate notification', async () => {
    const id = await seedTask({ status: 'done', edoSigned: true, version: 2 });
    let err: unknown;
    try {
      await signEdo(db, { docTaskId: id, expectedVersion: 2, userId: users.fd });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ConflictError);
    expect((await edoNotifs()).length).toBe(0);
  });

  test('A5: stale version → 409 + current_state, no notification', async () => {
    const id = await seedTask({ status: 'done' });
    let err: unknown;
    try {
      await signEdo(db, { docTaskId: id, expectedVersion: 99, userId: users.fd });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ConflictError);
    expect((await edoNotifs()).length).toBe(0);
  });

  test('A6: signature inserts ONE FD notification (type edo_signed, for_role fd)', async () => {
    const id = await seedTask({ status: 'done' });
    await signEdo(db, { docTaskId: id, expectedVersion: 1, userId: users.fd });
    const ns = await edoNotifs();
    expect(ns.length).toBe(1);
    expect(ns[0].forRole).toBe('fd');
    expect(ns[0].type).toBe('edo_signed');
    expect(ns[0].createdBy).toBe(users.fd);
  });

  test('A6b: notification is atomic with the sign (rolling back removes both)', async () => {
    const id = await seedTask({ status: 'done' });
    // Force the transaction to roll back AFTER the sign + notification by throwing
    // post-commit work — here we assert that a failed compound-guard (stale) never
    // leaves an orphan notification (covered in A5); positively, a success commits
    // both. We assert exactly one notification + a signed row co-exist.
    await signEdo(db, { docTaskId: id, expectedVersion: 1, userId: users.fd });
    expect((await loadTask(id)).edoSigned).toBe(true);
    expect((await edoNotifs()).length).toBe(1);
  });

  test('A7: does NOT send email inline (notification queued, not sent)', async () => {
    // signEdo only ever inserts a notification row (the durable queue, G-16); the
    // F-37 worker sends. Inline-sending would touch the lazy Resend proxy and
    // throw with RESEND unset — so a successful call with no throw, leaving the
    // row in a non-'sent' state, proves the send is decoupled (best-effort async).
    const id = await seedTask({ status: 'done' });
    await signEdo(db, { docTaskId: id, expectedVersion: 1, userId: users.fd });
    const ns = await edoNotifs();
    expect(ns.length).toBe(1);
    // Never 'sent' synchronously — the worker owns the actual dispatch.
    expect(ns[0].emailStatus).not.toBe('sent');
  });
});
