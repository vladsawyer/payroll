import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { timesheetEntries } from '@payrollinc/database/schema';
import { eq } from 'drizzle-orm';
import { db } from '../../db';
import { ConflictError, ValidationError } from '../../lib/errors';
import * as effectiveRate from '../effective-rate';
import {
  seedClientProject,
  seedMember,
  seedTsEntry,
  seedTsRates,
  seedTsUsers,
  type TsUsers,
  truncateTimesheet,
} from './__fixtures__/timesheet-fixtures';
import { getGrid, upsertEntry } from './grid';

/**
 * payroll-cd8 TDD — grid service (getGrid / upsertEntry) over the live DB.
 *
 * The single most important guard: getGrid resolves the MEMBER rate
 * (YYYY-MM-15, getEffectiveMemberRate) and NEVER the assignment resolver
 * (YYYY-MM-01) — FACT-020/INV-29.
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
  await seedTsRates({ month: MONTH_DATE, workDays: 20 }); // workHours = 160
});

describe('getGrid — shape & members', () => {
  test('C24: returns the response shape; one row per active member', async () => {
    const cp = await seedClientProject({ curatorUserId: users.curator });
    await seedMember({ ...cp, curatorUserId: users.curator });
    await seedMember({ ...cp, curatorUserId: users.curator });
    const grid = await getGrid(db, { projectId: cp.projectId, month: MONTH });
    expect(grid.month).toBe(MONTH);
    expect(grid.projectId).toBe(cp.projectId);
    expect(grid.workDays).toBe(20);
    expect(grid.workHours).toBe(160);
    expect(grid.workHoursSource).toBe('rates');
    expect(grid.monthDays).toBe(30);
    expect(grid.members.length).toBe(2);
    expect(Array.isArray(grid.totalsToPerformer)).toBe(true);
    expect(Array.isArray(grid.totalsToClient)).toBe(true);
    expect(typeof grid.totalFilledHours).toBe('number');
  });

  test('C25: excludes inactive / soft-deleted members', async () => {
    const cp = await seedClientProject({ curatorUserId: users.curator });
    await seedMember({ ...cp, curatorUserId: users.curator }); // active
    await seedMember({ ...cp, curatorUserId: users.curator, active: false });
    await seedMember({ ...cp, curatorUserId: users.curator, deleted: true });
    const grid = await getGrid(db, { projectId: cp.projectId, month: MONTH });
    expect(grid.members.length).toBe(1);
  });

  test('C26: member with no entry → days {} and totalHours 0', async () => {
    const cp = await seedClientProject({ curatorUserId: users.curator });
    await seedMember({ ...cp, curatorUserId: users.curator });
    const grid = await getGrid(db, { projectId: cp.projectId, month: MONTH });
    expect(grid.members[0].days).toEqual({});
    expect(grid.members[0].totalHours).toBe(0);
  });

  test('C26b: attaches the days map from the entry', async () => {
    const cp = await seedClientProject({ curatorUserId: users.curator });
    const m = await seedMember({ ...cp, curatorUserId: users.curator });
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m.memberId,
      month: MONTH_DATE,
      days: { '1': 8, '2': 8 },
      updatedBy: users.curator,
    });
    const grid = await getGrid(db, { projectId: cp.projectId, month: MONTH });
    expect(grid.members[0].days).toEqual({ '1': 8, '2': 8 });
    expect(grid.members[0].totalHours).toBe(16);
  });

  test('C26c: fresh member (no entry) carries version 0 (payroll-umd, If-Match seed)', async () => {
    const cp = await seedClientProject({ curatorUserId: users.curator });
    await seedMember({ ...cp, curatorUserId: users.curator });
    const grid = await getGrid(db, { projectId: cp.projectId, month: MONTH });
    expect(grid.members[0].version).toBe(0);
  });

  test('C26d: member WITH an entry carries that entry version (payroll-umd)', async () => {
    const cp = await seedClientProject({ curatorUserId: users.curator });
    const m = await seedMember({ ...cp, curatorUserId: users.curator });
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m.memberId,
      month: MONTH_DATE,
      days: { '1': 8 },
      version: 3,
      updatedBy: users.curator,
    });
    const grid = await getGrid(db, { projectId: cp.projectId, month: MONTH });
    expect(grid.members[0].version).toBe(3);
  });
});

describe('getGrid — member rate (FACT-020/INV-29 guard)', () => {
  test('C27: uses MEMBER rate at YYYY-MM-15, never the assignment resolver', async () => {
    const cp = await seedClientProject({ curatorUserId: users.curator });
    await seedMember({
      ...cp,
      curatorUserId: users.curator,
      rate: '123.0000',
      rateCurrency: 'EUR',
    });

    const memberSpy = spyOn(effectiveRate, 'getEffectiveMemberRate');
    const assignmentSpy = spyOn(effectiveRate, 'getEffectiveAssignmentRate');

    const grid = await getGrid(db, { projectId: cp.projectId, month: MONTH });
    expect(memberSpy).toHaveBeenCalled();
    // The member id (not assignment id) is the first arg.
    expect(memberSpy.mock.calls[0][0]).toBe(grid.members[0].teamMemberId);
    expect(assignmentSpy).not.toHaveBeenCalled();
    expect(grid.members[0].rate).toBe('123.0000');
    expect(grid.members[0].rateCurrency).toBe('EUR');

    memberSpy.mockRestore();
    assignmentSpy.mockRestore();
  });
});

describe('getGrid — overtime & totals', () => {
  test('C28: overtime flips strictly at totalHours > workHours', async () => {
    const cp = await seedClientProject({ curatorUserId: users.curator });
    const m1 = await seedMember({ ...cp, curatorUserId: users.curator });
    const m2 = await seedMember({ ...cp, curatorUserId: users.curator });
    // workHours = 160. Build days summing to exactly 160 and to 160.5.
    const exact: Record<string, number> = {};
    for (let d = 1; d <= 20; d++) exact[String(d)] = 8; // 160 (incl weekends but sum-only)
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m1.memberId,
      month: MONTH_DATE,
      days: exact,
      updatedBy: users.curator,
    });
    const over = { ...exact, '21': 0.5 }; // 160.5
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m2.memberId,
      month: MONTH_DATE,
      days: over,
      updatedBy: users.curator,
    });
    const grid = await getGrid(db, { projectId: cp.projectId, month: MONTH });
    const byId = Object.fromEntries(grid.members.map((mm) => [mm.teamMemberId, mm]));
    expect(byId[m1.memberId].overtime).toBe(false);
    expect(byId[m2.memberId].overtime).toBe(true);
  });

  test('C29: no false overtime when source unset (workHours 0)', async () => {
    // Clear rates so workHoursSource = unset (no prod_calendar either).
    await truncateTimesheet();
    const cp = await seedClientProject({ curatorUserId: users.curator });
    const m = await seedMember({ ...cp, curatorUserId: users.curator });
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m.memberId,
      month: MONTH_DATE,
      days: { '1': 8 },
      updatedBy: users.curator,
    });
    const grid = await getGrid(db, { projectId: cp.projectId, month: MONTH });
    expect(grid.workHoursSource).toBe('unset');
    expect(grid.members[0].overtime).toBe(false);
  });

  test('C30: dayTotals are column sums across members', async () => {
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
      days: { '1': 4, '2': 8 },
      updatedBy: users.curator,
    });
    const grid = await getGrid(db, { projectId: cp.projectId, month: MONTH });
    expect(grid.dayTotals['1']).toBe(12);
    expect(grid.dayTotals['2']).toBe(8);
  });

  test('C31/33: totalsToPerformer single-currency, money string-decimals (no float)', async () => {
    const cp = await seedClientProject({ curatorUserId: users.curator });
    // monthly rate 100 USD, workDays 20 → per-day 5; member works 20h → 0.1+0.2-style
    const m1 = await seedMember({
      ...cp,
      curatorUserId: users.curator,
      rate: '0.1000',
      rateCurrency: 'USD',
      rateType: 'hourly',
    });
    const m2 = await seedMember({
      ...cp,
      curatorUserId: users.curator,
      rate: '0.2000',
      rateCurrency: 'USD',
      rateType: 'hourly',
    });
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m1.memberId,
      month: MONTH_DATE,
      days: { '1': 1 },
      updatedBy: users.curator,
    });
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m2.memberId,
      month: MONTH_DATE,
      days: { '1': 1 },
      updatedBy: users.curator,
    });
    const grid = await getGrid(db, { projectId: cp.projectId, month: MONTH });
    expect(grid.totalsToPerformer.length).toBe(1);
    expect(grid.totalsToPerformer[0].currency).toBe('USD');
    // 0.1*1 + 0.2*1 = exactly 0.3000 (string-decimal, not 0.30000000000000004).
    expect(grid.totalsToPerformer[0].amount).toBe('0.3000');
  });

  test('C32: totalsToPerformer multi-currency grouped (one entry per currency)', async () => {
    const cp = await seedClientProject({ curatorUserId: users.curator });
    const codes = ['RUB', 'USD', 'EUR'] as const;
    for (const code of codes) {
      const m = await seedMember({
        ...cp,
        curatorUserId: users.curator,
        rate: '10.0000',
        rateCurrency: code,
        rateType: 'hourly',
      });
      await seedTsEntry({
        projectId: cp.projectId,
        teamMemberId: m.memberId,
        month: MONTH_DATE,
        days: { '1': 1 },
        updatedBy: users.curator,
      });
    }
    const grid = await getGrid(db, { projectId: cp.projectId, month: MONTH });
    expect(grid.totalsToPerformer.length).toBe(3);
    const byCur = Object.fromEntries(grid.totalsToPerformer.map((t) => [t.currency, t.amount]));
    expect(byCur.RUB).toBe('10.0000');
    expect(byCur.USD).toBe('10.0000');
    expect(byCur.EUR).toBe('10.0000');
  });

  test('C34: totalFilledHours = sum of every member totalHours; 0 when empty', async () => {
    const cp = await seedClientProject({ curatorUserId: users.curator });
    const m1 = await seedMember({ ...cp, curatorUserId: users.curator });
    await seedMember({ ...cp, curatorUserId: users.curator }); // empty
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m1.memberId,
      month: MONTH_DATE,
      days: { '1': 8, '2': 8 },
      updatedBy: users.curator,
    });
    const grid = await getGrid(db, { projectId: cp.projectId, month: MONTH });
    expect(grid.totalFilledHours).toBe(16);

    const cp2 = await seedClientProject({ curatorUserId: users.curator });
    await seedMember({ ...cp2, curatorUserId: users.curator });
    const grid2 = await getGrid(db, { projectId: cp2.projectId, month: MONTH });
    expect(grid2.totalFilledHours).toBe(0);
  });
});

describe('upsertEntry', () => {
  async function oneMember() {
    const cp = await seedClientProject({ curatorUserId: users.curator });
    const m = await seedMember({ ...cp, curatorUserId: users.curator });
    return { cp, m };
  }

  test('C35: happy path inserts version 1, persists days, stamps updated_by', async () => {
    const { cp, m } = await oneMember();
    const row = await upsertEntry(db, {
      projectId: cp.projectId,
      teamMemberId: m.memberId,
      month: MONTH,
      days: { '1': 8 },
      userId: users.curator,
      expectedVersion: 0,
    });
    expect(row.version).toBe(1);
    expect(row.days).toEqual({ '1': 8 });
    expect(row.updatedBy).toBe(users.curator);
  });

  test('C36: ON CONFLICT updates + bumps version', async () => {
    const { cp, m } = await oneMember();
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m.memberId,
      month: MONTH_DATE,
      days: { '1': 8 },
      version: 1,
      updatedBy: users.curator,
    });
    const row = await upsertEntry(db, {
      projectId: cp.projectId,
      teamMemberId: m.memberId,
      month: MONTH,
      days: { '1': 8, '2': 4 },
      userId: users.curator,
      expectedVersion: 1,
    });
    expect(row.version).toBe(2);
    expect(row.days).toEqual({ '1': 8, '2': 4 });
  });

  test('C37: stale version → ConflictError(409); no write', async () => {
    const { cp, m } = await oneMember();
    await seedTsEntry({
      projectId: cp.projectId,
      teamMemberId: m.memberId,
      month: MONTH_DATE,
      days: { '1': 8 },
      version: 2,
      updatedBy: users.curator,
    });
    let err: unknown;
    try {
      await upsertEntry(db, {
        projectId: cp.projectId,
        teamMemberId: m.memberId,
        month: MONTH,
        days: { '1': 4 },
        userId: users.curator,
        expectedVersion: 1,
      });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ConflictError);
    const [row] = await db
      .select()
      .from(timesheetEntries)
      .where(eq(timesheetEntries.teamMemberId, m.memberId));
    expect(row.version).toBe(2);
    expect(row.days).toEqual({ '1': 8 });
  });

  test('C38: server re-validates step/cap → ValidationError(422)', async () => {
    const { cp, m } = await oneMember();
    for (const bad of [{ '1': 7.3 }, { '1': 25 }]) {
      let err: unknown;
      try {
        await upsertEntry(db, {
          projectId: cp.projectId,
          teamMemberId: m.memberId,
          month: MONTH,
          days: bad,
          userId: users.curator,
          expectedVersion: 0,
        });
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(ValidationError);
    }
  });

  test('C39: rejects hours on a weekend day → 422', async () => {
    const { cp, m } = await oneMember();
    // 2026-06-06 is Saturday.
    let err: unknown;
    try {
      await upsertEntry(db, {
        projectId: cp.projectId,
        teamMemberId: m.memberId,
        month: MONTH,
        days: { '6': 8 },
        userId: users.curator,
        expectedVersion: 0,
      });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ValidationError);
  });

  test('C40: accepts empty {} (FT-toggle clear)', async () => {
    const { cp, m } = await oneMember();
    const row = await upsertEntry(db, {
      projectId: cp.projectId,
      teamMemberId: m.memberId,
      month: MONTH,
      days: {},
      userId: users.curator,
      expectedVersion: 0,
    });
    expect(row.days).toEqual({});
    expect(row.version).toBe(1);
  });
});
