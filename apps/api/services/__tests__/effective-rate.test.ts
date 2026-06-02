import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  clients,
  developers,
  projects,
  projectTeamMembers,
  projectTeamRateHistory,
  user,
} from '@payrollinc/database/schema';
import { inArray } from 'drizzle-orm';
import { db } from '../../db';
import { getEffectiveMemberRate, monthMid } from '../effective-rate';

/** payroll-dfn TDD section B — effective-rate resolver. Pivots on the 15th
 * (YYYY-MM-15, INV-28). Kept DISTINCT from the assignment resolver (INV-29). */

const reg = {
  history: [] as string[],
  members: [] as string[],
  projects: [] as string[],
  clients: [] as string[],
  developers: [] as string[],
  users: [] as string[],
};

let userId: string;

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
});

afterEach(async () => {
  if (reg.history.length)
    await db
      .delete(projectTeamRateHistory)
      .where(inArray(projectTeamRateHistory.id, reg.history.splice(0)));
  if (reg.members.length)
    await db
      .delete(projectTeamMembers)
      .where(inArray(projectTeamMembers.id, reg.members.splice(0)));
  if (reg.projects.length)
    await db.delete(projects).where(inArray(projects.id, reg.projects.splice(0)));
  if (reg.clients.length)
    await db.delete(clients).where(inArray(clients.id, reg.clients.splice(0)));
  if (reg.developers.length)
    await db.delete(developers).where(inArray(developers.id, reg.developers.splice(0)));
  if (reg.users.length) await db.delete(user).where(inArray(user.id, reg.users.splice(0)));
});

async function seedMember(): Promise<string> {
  const cid = crypto.randomUUID();
  await db.insert(clients).values({ id: cid, name: 'C', curatorUserId: userId, updatedBy: userId });
  reg.clients.push(cid);
  const pid = crypto.randomUUID();
  await db
    .insert(projects)
    .values({ id: pid, clientId: cid, curatorUserId: userId, name: 'P', updatedBy: userId });
  reg.projects.push(pid);
  const did = crypto.randomUUID();
  await db.insert(developers).values({ id: did, name: 'D', updatedBy: userId });
  reg.developers.push(did);
  const mid = crypto.randomUUID();
  await db.insert(projectTeamMembers).values({
    id: mid,
    projectId: pid,
    devId: did,
    curatorUserId: userId,
    startDate: '2026-01-01',
    rate: '100',
    rateType: 'daily',
    rateCurrency: 'USD',
    rateEffectiveFrom: '2026-01-01',
    updatedBy: userId,
  });
  reg.members.push(mid);
  return mid;
}

async function seedInterval(
  memberId: string,
  effectiveFrom: string,
  effectiveTo: string | null,
  rate: string
): Promise<void> {
  const hid = crypto.randomUUID();
  await db.insert(projectTeamRateHistory).values({
    id: hid,
    memberId,
    rate,
    rateCurrency: 'USD',
    rateType: 'daily',
    effectiveFrom,
    effectiveTo,
    changedBy: userId,
  });
  reg.history.push(hid);
}

describe('monthMid', () => {
  test('YYYY-MM → YYYY-MM-15', () => {
    expect(monthMid('2026-03')).toBe('2026-03-15');
    expect(monthMid('2026-12')).toBe('2026-12-15');
  });
});

describe('getEffectiveMemberRate — month-mid pivot (B5)', () => {
  test('open interval from 2026-03-10 is effective for March (mid 03-15), not February', async () => {
    const m = await seedMember();
    await seedInterval(m, '2026-03-10', null, '500');
    const march = await getEffectiveMemberRate(m, '2026-03');
    expect(march?.rate).toBe('500.0000');
    const feb = await getEffectiveMemberRate(m, '2026-02');
    expect(feb).toBeUndefined();
  });
});

describe('boundary (B6)', () => {
  test('interval from 2026-03-16 NOT effective for March; effective for April', async () => {
    const m = await seedMember();
    await seedInterval(m, '2026-03-16', null, '600');
    expect(await getEffectiveMemberRate(m, '2026-03')).toBeUndefined();
    expect((await getEffectiveMemberRate(m, '2026-04'))?.rate).toBe('600.0000');
  });

  test('interval closed exactly on the mid (..2026-03-15] is effective for March', async () => {
    const m = await seedMember();
    await seedInterval(m, '2026-01-01', '2026-03-15', '700');
    expect((await getEffectiveMemberRate(m, '2026-03'))?.rate).toBe('700.0000');
  });
});

describe('two consecutive intervals (B7)', () => {
  test('A closed 2026-03-14, B open from 2026-03-15 → March resolves to B (one row)', async () => {
    const m = await seedMember();
    await seedInterval(m, '2026-01-01', '2026-03-14', '100'); // rate A
    await seedInterval(m, '2026-03-15', null, '200'); // rate B (open)
    const march = await getEffectiveMemberRate(m, '2026-03');
    expect(march?.rate).toBe('200.0000');
    expect(march?.effectiveFrom).toBe('2026-03-15');
  });
});

describe('INV-29 separation (B8)', () => {
  test('resolver is named getEffectiveMemberRate and pivots on the 15th, not the 1st', async () => {
    const m = await seedMember();
    // interval starting on the 5th: a 1st-pivot would EXCLUDE March (1st < 5th),
    // but a 15th-pivot INCLUDES March (15th >= 5th) → proves the 15th pivot.
    await seedInterval(m, '2026-03-05', null, '800');
    expect((await getEffectiveMemberRate(m, '2026-03'))?.rate).toBe('800.0000');
    // a member interval starting on the 20th is NOT effective for the month
    // whose mid (15th) precedes it.
    const m2 = await seedMember();
    await seedInterval(m2, '2026-03-20', null, '900');
    expect(await getEffectiveMemberRate(m2, '2026-03')).toBeUndefined();
  });
});
