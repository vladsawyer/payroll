import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { assignments, idempotencyKeys, monthlyEntries } from '@payrollinc/database/schema';
import { eq } from 'drizzle-orm';
import { db } from '../../db';
import { ConflictError } from '../../lib/errors';
import {
  seedClientProject,
  seedMember,
  seedTsEntry,
  seedTsUsers,
  type TsUsers,
  truncateTimesheet,
} from './__fixtures__/timesheet-fixtures';
import { syncToPayments } from './sync';

/**
 * payroll-nat TDD — syncToPayments: the INV-32 atomic idempotent transfer of
 * timesheet hours into monthly_entries. The suite is the safety net for the
 * single-transaction / full-rollback / G-15 idempotency state machine.
 */

const MONTH = '2026-06';
const MONTH_DATE = '2026-06-01';
let users: TsUsers;

beforeAll(async () => {
  users = await seedTsUsers();
});
afterAll(async () => {
  await truncateTimesheet();
  await users.cleanup();
});
beforeEach(async () => {
  await truncateTimesheet();
});

let keyCounter = 0;
function freshKey() {
  keyCounter += 1;
  return `sync-key-${keyCounter}-${crypto.randomUUID()}`;
}

async function entriesFor(month = MONTH_DATE) {
  return db.select().from(monthlyEntries).where(eq(monthlyEntries.month, month));
}

describe('happy path / writes', () => {
  test('B9: first call creates entries', async () => {
    const cp = await seedClientProject({ curatorUserId: users.curator });
    const m1 = await seedMember({ ...cp, curatorUserId: users.curator });
    const m2 = await seedMember({ ...cp, curatorUserId: users.curator });
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m1.memberId,
      month: MONTH_DATE,
      days: { '1': 8 },
      updatedBy: users.curator,
    });
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m2.memberId,
      month: MONTH_DATE,
      days: { '1': 8 },
      updatedBy: users.curator,
    });

    const { result, statusCode } = await syncToPayments(db, {
      clientId: cp.clientId,
      month: MONTH,
      idempotencyKey: freshKey(),
      userId: users.curator,
    });
    expect(statusCode).toBe(200);
    expect(result).toEqual({ created: 2, updated: 0, skipped: 0, errors: [] });
    expect((await entriesFor()).length).toBe(2);
  });

  test('B10: routes curator_user_id from MEMBER, not project (INV-50)', async () => {
    // project curated by curator2, member curated by curator → entry routes to curator.
    const cp = await seedClientProject({
      curatorUserId: users.curator,
      projectCuratorUserId: users.curator2,
    });
    const m = await seedMember({ ...cp, curatorUserId: users.curator });
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m.memberId,
      month: MONTH_DATE,
      days: { '1': 8 },
      updatedBy: users.curator,
    });
    await syncToPayments(db, {
      clientId: cp.clientId,
      month: MONTH,
      idempotencyKey: freshKey(),
      userId: users.curator,
    });
    const [entry] = await entriesFor();
    expect(entry.curatorUserId).toBe(users.curator);
  });

  test('B11: new entry defaults (performer_id, dev_id, not_ready, adjustment 0, version 1)', async () => {
    const cp = await seedClientProject({ curatorUserId: users.curator });
    const m = await seedMember({ ...cp, curatorUserId: users.curator });
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m.memberId,
      month: MONTH_DATE,
      days: { '1': 8 },
      updatedBy: users.curator,
    });
    await syncToPayments(db, {
      clientId: cp.clientId,
      month: MONTH,
      idempotencyKey: freshKey(),
      userId: users.curator,
    });
    const [entry] = await entriesFor();
    expect(entry.devId).toBe(m.devId);
    expect(entry.performerId).toBe(m.performerId);
    expect(entry.paymentStatus).toBe('not_ready');
    expect(Number(entry.adjustment)).toBe(0);
    expect(entry.version).toBe(1);
    // an assignment was auto-created for this member
    const asg = await db.select().from(assignments).where(eq(assignments.id, entry.assignmentId));
    expect(asg.length).toBe(1);
    expect(asg[0].devId).toBe(m.devId);
  });

  test('B12: worked monthly formula round((totalHours/8)*100)/100', async () => {
    const cp = await seedClientProject({ curatorUserId: users.curator });
    const m = await seedMember({ ...cp, curatorUserId: users.curator, rateType: 'monthly' });
    // 20 working hours → 20/8 = 2.5 man-days
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m.memberId,
      month: MONTH_DATE,
      days: { '1': 8, '2': 8, '3': 4 },
      updatedBy: users.curator,
    });
    await syncToPayments(db, {
      clientId: cp.clientId,
      month: MONTH,
      idempotencyKey: freshKey(),
      userId: users.curator,
    });
    const [entry] = await entriesFor();
    expect(entry.worked).toBe('2.50');
  });

  test('B13: worked monthly rounding edge (10h→1.25, 7h→0.88)', async () => {
    const cp = await seedClientProject({ curatorUserId: users.curator });
    const m10 = await seedMember({ ...cp, curatorUserId: users.curator, rateType: 'monthly' });
    const m7 = await seedMember({ ...cp, curatorUserId: users.curator, rateType: 'monthly' });
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m10.memberId,
      month: MONTH_DATE,
      days: { '1': 8, '2': 2 },
      updatedBy: users.curator,
    });
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m7.memberId,
      month: MONTH_DATE,
      days: { '1': 7 },
      updatedBy: users.curator,
    });
    await syncToPayments(db, {
      clientId: cp.clientId,
      month: MONTH,
      idempotencyKey: freshKey(),
      userId: users.curator,
    });
    const rows = await entriesFor();
    const byDev = Object.fromEntries(rows.map((r) => [r.devId, r.worked]));
    expect(byDev[m10.devId]).toBe('1.25');
    expect(byDev[m7.devId]).toBe('0.88');
  });

  test('B14: worked hourly formula = totalHours', async () => {
    const cp = await seedClientProject({ curatorUserId: users.curator });
    const m = await seedMember({ ...cp, curatorUserId: users.curator, rateType: 'hourly' });
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m.memberId,
      month: MONTH_DATE,
      days: { '1': 8, '2': 8, '3': 8, '6': 8, '7': 5.5 },
      updatedBy: users.curator,
    });
    await syncToPayments(db, {
      clientId: cp.clientId,
      month: MONTH,
      idempotencyKey: freshKey(),
      userId: users.curator,
    });
    const [entry] = await entriesFor();
    expect(entry.worked).toBe('37.50');
  });

  test('B15: skips members with totalHours <= 0', async () => {
    const cp = await seedClientProject({ curatorUserId: users.curator });
    const m1 = await seedMember({ ...cp, curatorUserId: users.curator });
    const m2 = await seedMember({ ...cp, curatorUserId: users.curator });
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m1.memberId,
      month: MONTH_DATE,
      days: { '1': 8 },
      updatedBy: users.curator,
    });
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m2.memberId,
      month: MONTH_DATE,
      days: {},
      updatedBy: users.curator,
    });
    const { result } = await syncToPayments(db, {
      clientId: cp.clientId,
      month: MONTH,
      idempotencyKey: freshKey(),
      userId: users.curator,
    });
    expect(result.created).toBe(1);
    expect((await entriesFor()).length).toBe(1);
  });

  test('B16: no members with hours → no-op result', async () => {
    const cp = await seedClientProject({ curatorUserId: users.curator });
    const m = await seedMember({ ...cp, curatorUserId: users.curator });
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m.memberId,
      month: MONTH_DATE,
      days: {},
      updatedBy: users.curator,
    });
    const { result } = await syncToPayments(db, {
      clientId: cp.clientId,
      month: MONTH,
      idempotencyKey: freshKey(),
      userId: users.curator,
    });
    expect(result).toEqual({ created: 0, updated: 0, skipped: 0, errors: [] });
  });
});

describe('update vs skip', () => {
  test('B18: skips paid entry — not overwritten', async () => {
    const cp = await seedClientProject({ curatorUserId: users.curator });
    const m = await seedMember({ ...cp, curatorUserId: users.curator, rateType: 'hourly' });
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m.memberId,
      month: MONTH_DATE,
      days: { '1': 8 },
      updatedBy: users.curator,
    });
    // first sync creates a not_ready entry
    await syncToPayments(db, {
      clientId: cp.clientId,
      month: MONTH,
      idempotencyKey: freshKey(),
      userId: users.curator,
    });
    const [created] = await entriesFor();
    // mark it paid + change worked manually
    await db
      .update(monthlyEntries)
      .set({ paymentStatus: 'paid', worked: '99.00', version: 5 })
      .where(eq(monthlyEntries.id, created.id));
    // bump timesheet hours then sync again
    await db
      .update((await import('@payrollinc/database/schema')).timesheetEntries)
      .set({ days: { '1': 8, '2': 8 } })
      .where(
        eq((await import('@payrollinc/database/schema')).timesheetEntries.teamMemberId, m.memberId)
      );
    const { result } = await syncToPayments(db, {
      clientId: cp.clientId,
      month: MONTH,
      idempotencyKey: freshKey(),
      userId: users.curator,
    });
    expect(result.skipped).toBe(1);
    expect(result.updated).toBe(0);
    const [after] = await entriesFor();
    expect(after.worked).toBe('99.00'); // unchanged
    expect(after.version).toBe(5); // unchanged
  });

  test('B17: updates existing non-paid entry, bumps version, only touches worked', async () => {
    const cp = await seedClientProject({ curatorUserId: users.curator });
    const m = await seedMember({ ...cp, curatorUserId: users.curator, rateType: 'hourly' });
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m.memberId,
      month: MONTH_DATE,
      days: { '1': 8 },
      updatedBy: users.curator,
    });
    await syncToPayments(db, {
      clientId: cp.clientId,
      month: MONTH,
      idempotencyKey: freshKey(),
      userId: users.curator,
    });
    const [created] = await entriesFor();
    await db
      .update(monthlyEntries)
      .set({ comment: 'keep me', adjustment: '5.0000' })
      .where(eq(monthlyEntries.id, created.id));
    await db
      .update((await import('@payrollinc/database/schema')).timesheetEntries)
      .set({ days: { '1': 8, '2': 8 } })
      .where(
        eq((await import('@payrollinc/database/schema')).timesheetEntries.teamMemberId, m.memberId)
      );
    const { result } = await syncToPayments(db, {
      clientId: cp.clientId,
      month: MONTH,
      idempotencyKey: freshKey(),
      userId: users.curator,
    });
    expect(result.updated).toBe(1);
    const [after] = await entriesFor();
    expect(after.worked).toBe('16.00');
    expect(after.version).toBe(created.version + 1);
    expect(after.comment).toBe('keep me'); // untouched
    expect(after.adjustment).toBe('5.0000'); // untouched
  });
});

describe('auto-create assignments (G-12)', () => {
  test('B22: NULL client_role → errors[] + still syncs under sentinel', async () => {
    const cp = await seedClientProject({ curatorUserId: users.curator });
    const m = await seedMember({ ...cp, curatorUserId: users.curator, withClientRole: false });
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m.memberId,
      month: MONTH_DATE,
      days: { '1': 8 },
      updatedBy: users.curator,
    });
    const { result } = await syncToPayments(db, {
      clientId: cp.clientId,
      month: MONTH,
      idempotencyKey: freshKey(),
      userId: users.curator,
    });
    expect(result.created).toBe(1);
    expect(result.errors.length).toBe(1);
    expect(result.errors[0].teamMemberId).toBe(m.memberId);
    const [asg] = await db.select().from(assignments).where(eq(assignments.devId, m.devId));
    expect(asg.role).toBe('__synced__');
  });
});

describe('idempotency end-to-end (G-15/INV-32)', () => {
  test('B23: replay same key+hash returns stored response WITHOUT re-applying', async () => {
    const cp = await seedClientProject({ curatorUserId: users.curator });
    const m1 = await seedMember({ ...cp, curatorUserId: users.curator });
    const m2 = await seedMember({ ...cp, curatorUserId: users.curator });
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m1.memberId,
      month: MONTH_DATE,
      days: { '1': 8 },
      updatedBy: users.curator,
    });
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m2.memberId,
      month: MONTH_DATE,
      days: { '1': 8 },
      updatedBy: users.curator,
    });
    const key = freshKey();
    const first = await syncToPayments(db, {
      clientId: cp.clientId,
      month: MONTH,
      idempotencyKey: key,
      userId: users.curator,
    });
    const rowsAfterFirst = await entriesFor();
    const versionsAfterFirst = rowsAfterFirst.map((r) => r.version);
    const second = await syncToPayments(db, {
      clientId: cp.clientId,
      month: MONTH,
      idempotencyKey: key,
      userId: users.curator,
    });
    expect(second.result).toEqual(first.result);
    const rowsAfterSecond = await entriesFor();
    expect(rowsAfterSecond.length).toBe(rowsAfterFirst.length);
    expect(rowsAfterSecond.map((r) => r.version).sort()).toEqual(versionsAfterFirst.sort());
  });

  test('B24: same key, DIFFERENT request (month) → 409', async () => {
    const cp = await seedClientProject({ curatorUserId: users.curator });
    const m = await seedMember({ ...cp, curatorUserId: users.curator });
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m.memberId,
      month: MONTH_DATE,
      days: { '1': 8 },
      updatedBy: users.curator,
    });
    const key = freshKey();
    await syncToPayments(db, {
      clientId: cp.clientId,
      month: MONTH,
      idempotencyKey: key,
      userId: users.curator,
    });
    let err: unknown;
    try {
      await syncToPayments(db, {
        clientId: cp.clientId,
        month: '2026-07',
        idempotencyKey: key,
        userId: users.curator,
      });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ConflictError);
  });

  test('B25: in_progress concurrent → 409', async () => {
    const cp = await seedClientProject({ curatorUserId: users.curator });
    const m = await seedMember({ ...cp, curatorUserId: users.curator });
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m.memberId,
      month: MONTH_DATE,
      days: { '1': 8 },
      updatedBy: users.curator,
    });
    const key = freshKey();
    // simulate an existing in_progress row for this key+hash
    const { canonicalRequestHash } = await import('../../lib/idempotency');
    const requestHash = canonicalRequestHash({
      method: 'POST',
      path: `/api/v1/clients/${cp.clientId}/timesheet/sync-to-payments`,
      clientId: cp.clientId,
      month: MONTH,
    });
    await db
      .insert(idempotencyKeys)
      .values({ key, scope: 'sync_to_payments', requestHash, status: 'in_progress' });
    let err: unknown;
    try {
      await syncToPayments(db, {
        clientId: cp.clientId,
        month: MONTH,
        idempotencyKey: key,
        userId: users.curator,
      });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ConflictError);
  });
});

describe('atomicity / full rollback (critical)', () => {
  test('B27/B28: mid-batch hard error → FULL rollback incl. auto-created assignment; retry succeeds', async () => {
    const cp = await seedClientProject({ curatorUserId: users.curator });
    const m1 = await seedMember({ ...cp, curatorUserId: users.curator });
    const m2 = await seedMember({ ...cp, curatorUserId: users.curator });
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m1.memberId,
      month: MONTH_DATE,
      days: { '1': 8 },
      updatedBy: users.curator,
    });
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m2.memberId,
      month: MONTH_DATE,
      days: { '1': 8 },
      updatedBy: users.curator,
    });

    const key = freshKey();
    let err: unknown;
    try {
      await syncToPayments(db, {
        clientId: cp.clientId,
        month: MONTH,
        idempotencyKey: key,
        userId: users.curator,
        // inject a throw on the 2nd processed member
        __failOnMemberIndex: 1,
      });
    } catch (e) {
      err = e;
    }
    expect(err).toBeDefined();
    // NOTHING persisted: no entries, no auto-created assignments, key rolled back.
    expect((await entriesFor()).length).toBe(0);
    expect((await db.select().from(assignments)).length).toBe(0);
    expect(
      (await db.select().from(idempotencyKeys).where(eq(idempotencyKeys.key, key))).length
    ).toBe(0);

    // B28: a retry with the SAME key now succeeds cleanly (in_progress was rolled back).
    const { result } = await syncToPayments(db, {
      clientId: cp.clientId,
      month: MONTH,
      idempotencyKey: key,
      userId: users.curator,
    });
    expect(result.created).toBe(2);
    expect((await entriesFor()).length).toBe(2);
  });

  test('B29: soft errors (sentinel role) do NOT roll back — batch commits', async () => {
    const cp = await seedClientProject({ curatorUserId: users.curator });
    const m = await seedMember({ ...cp, curatorUserId: users.curator, withClientRole: false });
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m.memberId,
      month: MONTH_DATE,
      days: { '1': 8 },
      updatedBy: users.curator,
    });
    const { result } = await syncToPayments(db, {
      clientId: cp.clientId,
      month: MONTH,
      idempotencyKey: freshKey(),
      userId: users.curator,
    });
    expect(result.created).toBe(1);
    expect(result.errors.length).toBe(1);
    expect((await entriesFor()).length).toBe(1);
  });
});

describe('mixed batch', () => {
  test('B19: one new, one updatable, one paid → {created:1, updated:1, skipped:1}', async () => {
    const cp = await seedClientProject({ curatorUserId: users.curator });
    const mNew = await seedMember({ ...cp, curatorUserId: users.curator, rateType: 'hourly' });
    const mUpd = await seedMember({ ...cp, curatorUserId: users.curator, rateType: 'hourly' });
    const mPaid = await seedMember({ ...cp, curatorUserId: users.curator, rateType: 'hourly' });
    for (const mm of [mNew, mUpd, mPaid]) {
      await seedTsEntry({
        projectId: cp.projectId,
        teamMemberId: mm.memberId,
        month: MONTH_DATE,
        days: { '1': 8 },
        updatedBy: users.curator,
      });
    }
    // pre-create entries for mUpd (not paid) and mPaid (paid) via a first sync, then adjust.
    await syncToPayments(db, {
      clientId: cp.clientId,
      month: MONTH,
      idempotencyKey: freshKey(),
      userId: users.curator,
    });
    // delete the mNew entry so it is created fresh next time
    const all = await entriesFor();
    const byDev = Object.fromEntries(all.map((r) => [r.devId, r]));
    await db.delete(monthlyEntries).where(eq(monthlyEntries.id, byDev[mNew.devId].id));
    await db
      .update(monthlyEntries)
      .set({ paymentStatus: 'paid' })
      .where(eq(monthlyEntries.id, byDev[mPaid.devId].id));
    // bump hours so the updatable one changes
    const { timesheetEntries } = await import('@payrollinc/database/schema');
    await db
      .update(timesheetEntries)
      .set({ days: { '1': 8, '2': 8 } })
      .where(eq(timesheetEntries.teamMemberId, mUpd.memberId));
    const { result } = await syncToPayments(db, {
      clientId: cp.clientId,
      month: MONTH,
      idempotencyKey: freshKey(),
      userId: users.curator,
    });
    expect(result).toEqual({ created: 1, updated: 1, skipped: 1, errors: [] });
  });
});
