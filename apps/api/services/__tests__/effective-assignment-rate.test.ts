import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  assignmentRateHistory,
  assignments,
  clients,
  developers,
  projects,
  projectTeamMembers,
  projectTeamRateHistory,
  user,
} from '@payrollinc/database/schema';
import { inArray } from 'drizzle-orm';
import { db } from '../../db';
import {
  getEffectiveAssignmentRate,
  getEffectiveMemberRate,
  monthMid,
  monthStart,
} from '../effective-rate';

/**
 * payroll-xob TDD — `getEffectiveAssignmentRate` (anchor YYYY-MM-01, INV-27),
 * kept DISTINCT from `getEffectiveMemberRate` (YYYY-MM-15, INV-28 / INV-29).
 * DB-backed: drives the real Drizzle query against seeded
 * `assignment_rate_history` rows in a per-test registry cleaned in afterEach.
 */

const reg = {
  arh: [] as string[],
  ptrh: [] as string[],
  members: [] as string[],
  assignments: [] as string[],
  projects: [] as string[],
  clients: [] as string[],
  developers: [] as string[],
  users: [] as string[],
};

let userId: string;
let devId: string;
let projectId: string;

beforeEach(async () => {
  userId = crypto.randomUUID();
  await db.insert(user).values({
    id: userId,
    name: 'Curator',
    email: `${userId}@ex.test`,
    emailVerified: false,
    role: 'curator',
  });
  reg.users.push(userId);

  const cid = crypto.randomUUID();
  await db.insert(clients).values({ id: cid, name: 'C', curatorUserId: userId, updatedBy: userId });
  reg.clients.push(cid);

  projectId = crypto.randomUUID();
  await db
    .insert(projects)
    .values({ id: projectId, clientId: cid, curatorUserId: userId, name: 'P', updatedBy: userId });
  reg.projects.push(projectId);

  devId = crypto.randomUUID();
  await db.insert(developers).values({ id: devId, name: 'D', updatedBy: userId });
  reg.developers.push(devId);
});

afterEach(async () => {
  if (reg.arh.length)
    await db
      .delete(assignmentRateHistory)
      .where(inArray(assignmentRateHistory.id, reg.arh.splice(0)));
  if (reg.ptrh.length)
    await db
      .delete(projectTeamRateHistory)
      .where(inArray(projectTeamRateHistory.id, reg.ptrh.splice(0)));
  if (reg.members.length)
    await db
      .delete(projectTeamMembers)
      .where(inArray(projectTeamMembers.id, reg.members.splice(0)));
  if (reg.assignments.length)
    await db.delete(assignments).where(inArray(assignments.id, reg.assignments.splice(0)));
  if (reg.projects.length)
    await db.delete(projects).where(inArray(projects.id, reg.projects.splice(0)));
  if (reg.clients.length)
    await db.delete(clients).where(inArray(clients.id, reg.clients.splice(0)));
  if (reg.developers.length)
    await db.delete(developers).where(inArray(developers.id, reg.developers.splice(0)));
  if (reg.users.length) await db.delete(user).where(inArray(user.id, reg.users.splice(0)));
});

/** Seed an assignment for the shared dev/project with a unique role. */
async function seedAssignment(role = `R-${crypto.randomUUID()}`): Promise<string> {
  const aid = crypto.randomUUID();
  await db.insert(assignments).values({
    id: aid,
    projectId,
    devId,
    role,
    rateType: 'monthly',
    rate: '100',
    rateCurrency: 'USD',
    payoutCurrency: 'USD',
    updatedBy: userId,
  });
  reg.assignments.push(aid);
  return aid;
}

/** Seed an assignment_rate_history row. */
async function arh(
  assignmentId: string,
  effectiveFrom: string,
  rate: string,
  cur = 'USD'
): Promise<void> {
  const id = crypto.randomUUID();
  await db.insert(assignmentRateHistory).values({
    id,
    assignmentId,
    rate,
    rateCurrency: cur,
    effectiveFrom,
    changedBy: userId,
  });
  reg.arh.push(id);
}

/** Seed a project_team_members row (so its rate-history FK is satisfiable). */
async function seedMember(): Promise<string> {
  const mid = crypto.randomUUID();
  await db.insert(projectTeamMembers).values({
    id: mid,
    projectId,
    devId,
    curatorUserId: userId,
    startDate: '2026-01-01',
    rate: '100',
    rateType: 'monthly',
    rateCurrency: 'USD',
    rateEffectiveFrom: '2026-01-01',
    updatedBy: userId,
  });
  reg.members.push(mid);
  return mid;
}

/** Seed a project_team_rate_history interval (for the headline divergence test). */
async function ptrh(
  memberId: string,
  effectiveFrom: string,
  effectiveTo: string | null,
  rate: string
): Promise<void> {
  const id = crypto.randomUUID();
  await db.insert(projectTeamRateHistory).values({
    id,
    memberId,
    rate,
    rateCurrency: 'USD',
    rateType: 'monthly',
    effectiveFrom,
    effectiveTo,
    changedBy: userId,
  });
  reg.ptrh.push(id);
}

describe('monthStart (anchor helper, INV-27)', () => {
  test('YYYY-MM string → first-of-month YYYY-MM-01', () => {
    expect(monthStart('2026-03')).toBe('2026-03-01');
    expect(monthStart('2026-12')).toBe('2026-12-01');
  });

  test('Date is normalized to its month (late-UTC instant does not bleed forward)', () => {
    const d = new Date('2026-03-20T23:30:00Z');
    expect(monthStart(d)).toBe('2026-03-01');
    expect(monthMid(d)).toBe('2026-03-15');
  });
});

describe('getEffectiveAssignmentRate — anchor YYYY-MM-01 (INV-27)', () => {
  test('picks the MAX effective_from <= YYYY-MM-01 (happy path)', async () => {
    const a = await seedAssignment();
    await arh(a, '2026-01-01', '100.0000');
    await arh(a, '2026-02-01', '200.0000');
    const row = await getEffectiveAssignmentRate(a, '2026-02');
    expect(row?.rate).toBe('200.0000');
  });

  test('boundary: a row exactly on YYYY-MM-01 is INCLUDED; one on the 2nd is EXCLUDED', async () => {
    const a = await seedAssignment();
    await arh(a, '2026-01-01', '100.0000');
    await arh(a, '2026-02-02', '999.0000'); // after the Feb anchor (the 1st)
    const row = await getEffectiveAssignmentRate(a, '2026-02');
    expect(row?.effectiveFrom).toBe('2026-01-01');
    expect(row?.rate).toBe('100.0000');

    // and a row exactly on the 1st IS selected for that month
    const b = await seedAssignment();
    await arh(b, '2026-02-01', '300.0000');
    expect((await getEffectiveAssignmentRate(b, '2026-02'))?.rate).toBe('300.0000');
  });

  test('multiple eligible rows → returns the latest only (DESC LIMIT 1)', async () => {
    const a = await seedAssignment();
    await arh(a, '2026-01-01', '100.0000');
    await arh(a, '2026-01-15', '150.0000');
    await arh(a, '2026-02-01', '200.0000');
    const row = await getEffectiveAssignmentRate(a, '2026-03');
    expect(row?.rate).toBe('200.0000');
    expect(row?.effectiveFrom).toBe('2026-02-01');
  });

  test('no history before the anchor month → null/undefined', async () => {
    const a = await seedAssignment();
    await arh(a, '2026-05-01', '500.0000');
    expect(await getEffectiveAssignmentRate(a, '2026-03')).toBeUndefined();
  });

  test('scopes by assignmentId — rows for a different assignment are never returned', async () => {
    const a = await seedAssignment();
    const other = await seedAssignment();
    await arh(other, '2026-01-01', '777.0000');
    expect(await getEffectiveAssignmentRate(a, '2026-03')).toBeUndefined();
    await arh(a, '2026-01-01', '100.0000');
    expect((await getEffectiveAssignmentRate(a, '2026-03'))?.rate).toBe('100.0000');
  });

  test('returns the rate/rate_currency/effective_from shape', async () => {
    const a = await seedAssignment();
    await arh(a, '2026-01-01', '123.4500', 'EUR');
    const row = await getEffectiveAssignmentRate(a, '2026-02');
    expect(row?.rate).toBe('123.4500');
    expect(row?.rateCurrency).toBe('EUR');
    expect(row?.effectiveFrom).toBe('2026-01-01');
  });
});

describe('THE HEADLINE TEST — divergent histories, same month, DIFFERENT rates (INV-29)', () => {
  test('assignment anchor (01) and member anchor (15) resolve to different rates', async () => {
    // One logical dev+role for March 2026.
    const a = await seedAssignment();
    // assignment history: 02-01 = 100, 03-10 = 150 (the 03-10 row is AFTER 03-01).
    await arh(a, '2026-02-01', '100.0000');
    await arh(a, '2026-03-10', '150.0000');

    // member history: a prior closed interval up to 03-04 = 100, and an open
    // interval from 03-05 = 150 (covers 03-15).
    const memberId = await seedMember();
    await ptrh(memberId, '2026-02-01', '2026-03-04', '100.0000');
    await ptrh(memberId, '2026-03-05', null, '150.0000');

    const assignmentRate = await getEffectiveAssignmentRate(a, '2026-03'); // anchor 03-01
    const memberRate = await getEffectiveMemberRate(memberId, '2026-03'); // anchor 03-15

    expect(assignmentRate?.rate).toBe('100.0000'); // 03-10 is after the 1st → prior row
    expect(memberRate?.rate).toBe('150.0000'); // 03-15 is covered by the open interval

    // The load-bearing assertion: the two anchors diverge by design.
    expect(assignmentRate?.rate).not.toBe(memberRate?.rate);
  });
});

describe('INV-29 module guard (regression fence)', () => {
  test('the two resolvers are distinct, separately-named function references', () => {
    expect(typeof getEffectiveAssignmentRate).toBe('function');
    expect(typeof getEffectiveMemberRate).toBe('function');
    expect(getEffectiveAssignmentRate).not.toBe(getEffectiveMemberRate);
    expect(getEffectiveAssignmentRate.name).toBe('getEffectiveAssignmentRate');
    expect(getEffectiveMemberRate.name).toBe('getEffectiveMemberRate');
    // distinct anchors
    expect(monthStart('2026-03')).toBe('2026-03-01');
    expect(monthMid('2026-03')).toBe('2026-03-15');
    expect(monthStart('2026-03')).not.toBe(monthMid('2026-03'));
  });
});
