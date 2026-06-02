import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { notifications, reimbursements, user } from '@payrollinc/database/schema';
import { and, eq } from 'drizzle-orm';
import { db } from '../db';
import {
  type SeededFixtures,
  type SeededUsers,
  seedMasters,
  seedReimbursement,
  seedUsers,
  truncateReimbursements,
} from './__tests__/reimbursements-fixtures';
import { approveReimbursement, payReimbursement, returnReimbursement } from './reimbursements';

/**
 * payroll-ubx side-effect/integration TDD. FD return/pay fire curator
 * notifications (INV-45). Side effects are AFTER-commit, best-effort (G-16):
 * a failing notification/email must NOT roll back the transition. We assert the
 * durable notification rows and that the transition persists. (RESEND is not
 * configured in tests → dispatchEmailNow logs a failure but never throws.)
 */

let users: SeededUsers;
let f: SeededFixtures;

beforeAll(async () => {
  await truncateReimbursements();
  await db.execute(
    (await import('drizzle-orm')).sql`TRUNCATE TABLE notifications RESTART IDENTITY CASCADE`
  );
  users = await seedUsers();
});
afterAll(async () => {
  await truncateReimbursements();
  await db.execute(
    (await import('drizzle-orm')).sql`TRUNCATE TABLE notifications RESTART IDENTITY CASCADE`
  );
  await users.cleanup();
});
beforeEach(async () => {
  await truncateReimbursements();
  await db.execute(
    (await import('drizzle-orm')).sql`TRUNCATE TABLE notifications RESTART IDENTITY CASCADE`
  );
  f = { ...users, ...(await seedMasters(users)) };
});

async function notifsOfType(type: string) {
  return db.select().from(notifications).where(eq(notifications.type, type));
}

async function loadRow(id: string) {
  const [row] = await db.select().from(reimbursements).where(eq(reimbursements.id, id));
  return row;
}

describe('returnReimbursement side effects (ubx 18/19/36/38)', () => {
  test('18: one reimbursement_returned curator notification (for_role curator, created_by fd)', async () => {
    const id = await seedReimbursement(f, { status: 'sent', version: 1 });
    await returnReimbursement(f.fd, id, { return_comment: 'fix X', version: 1 });
    const rows = await notifsOfType('reimbursement_returned');
    expect(rows.length).toBe(1);
    expect(rows[0].forRole).toBe('curator');
    expect(rows[0].createdBy).toBe(f.fd.id);
  });

  test('36: email enqueued for the curator-creator email (resolved via created_by)', async () => {
    const id = await seedReimbursement(f, { status: 'sent', version: 1 });
    await returnReimbursement(f.fd, id, { return_comment: 'fix Y', version: 1 });
    const [n] = await notifsOfType('reimbursement_returned');
    // creator is curatorA — its email row is `${id}@ex.test`
    const [creator] = await db
      .select({ email: user.email })
      .from(user)
      .where(eq(user.id, f.curatorA.id));
    expect(n.emailTo).toBe(creator.email);
    // an email row is in the queue (pending) or already attempted (failed, no RESEND key).
    expect(['pending', 'failed', 'sent']).toContain(n.emailStatus);
    expect((await loadRow(id)).status).toBe('returned');
  });

  test('38: side-effect failure (no RESEND) does not throw nor revert; row persists returned', async () => {
    const id = await seedReimbursement(f, { status: 'sent', version: 1 });
    // returnReimbursement resolves even though email dispatch will fail (best-effort).
    const row = await returnReimbursement(f.fd, id, { return_comment: 'z', version: 1 });
    expect(row.status).toBe('returned');
    expect((await loadRow(id)).status).toBe('returned');
    // the durable notification row remains as the queue.
    expect((await notifsOfType('reimbursement_returned')).length).toBe(1);
  });
});

describe('payReimbursement side effects (ubx 23/37)', () => {
  test('23/37: one payment_paid curator notification (in-app only, email_status none)', async () => {
    const id = await seedReimbursement(f, { status: 'approved', version: 1 });
    await payReimbursement(f.fd, id, { version: 1 });
    const rows = await notifsOfType('payment_paid');
    expect(rows.length).toBe(1);
    expect(rows[0].forRole).toBe('curator');
    expect(rows[0].createdBy).toBe(f.fd.id);
    // payment_paid is in-app ONLY (INV-45).
    expect(rows[0].emailStatus).toBe('none');
    expect((await loadRow(id)).status).toBe('paid');
  });
});

describe('end-to-end (ubx 36/37)', () => {
  test('curatorA creates→sends, fd returns → returned + notification; fd approves+pays → paid + notification', async () => {
    // return flow
    const r1 = await seedReimbursement(f, { status: 'sent', version: 1 });
    await returnReimbursement(f.fd, r1, { return_comment: 'fix', version: 1 });
    expect((await loadRow(r1)).status).toBe('returned');

    // approve + pay flow
    const r2 = await seedReimbursement(f, { status: 'sent', version: 1 });
    const approved = await approveReimbursement(f.fd, r2, {
      charge_target: 'project',
      version: 1,
    });
    expect(approved.status).toBe('approved');
    const paid = await payReimbursement(f.fd, r2, { version: approved.version });
    expect(paid.status).toBe('paid');

    expect(
      (
        await db
          .select()
          .from(notifications)
          .where(and(eq(notifications.type, 'reimbursement_returned')))
      ).length
    ).toBe(1);
    expect((await notifsOfType('payment_paid')).length).toBe(1);
  });
});
