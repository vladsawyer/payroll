import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  assignments,
  clients,
  developers,
  monthlyEntries,
  performerPersonalDataHistory,
  performers,
  projects,
  projectTeamMembers,
  user,
} from '@payrollinc/database/schema';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { ValidationError } from '../../lib/errors';
import { createPerformer, softDeletePerformer } from '../performers';
import { ruOnly } from '../../test-helpers/performers';

const reg = {
  monthlyEntries: [] as string[],
  ptm: [] as string[],
  assignments: [] as string[],
  projects: [] as string[],
  clients: [] as string[],
  developers: [] as string[],
  performers: [] as string[],
  users: [] as string[],
};
let userId: string;

beforeEach(async () => {
  userId = crypto.randomUUID();
  await db.insert(user).values({
    id: userId,
    name: 'Doc',
    email: `${userId}@ex.test`,
    emailVerified: false,
    role: 'docrole',
  });
  reg.users.push(userId);
});

afterEach(async () => {
  if (reg.monthlyEntries.length)
    await db.delete(monthlyEntries).where(inArray(monthlyEntries.id, reg.monthlyEntries.splice(0)));
  if (reg.ptm.length)
    await db.delete(projectTeamMembers).where(inArray(projectTeamMembers.id, reg.ptm.splice(0)));
  if (reg.assignments.length)
    await db.delete(assignments).where(inArray(assignments.id, reg.assignments.splice(0)));
  if (reg.performers.length) {
    await db
      .delete(performerPersonalDataHistory)
      .where(inArray(performerPersonalDataHistory.performerId, reg.performers));
    await db.delete(performers).where(inArray(performers.id, reg.performers.splice(0)));
  }
  if (reg.projects.length)
    await db.delete(projects).where(inArray(projects.id, reg.projects.splice(0)));
  if (reg.clients.length)
    await db.delete(clients).where(inArray(clients.id, reg.clients.splice(0)));
  if (reg.developers.length)
    await db.delete(developers).where(inArray(developers.id, reg.developers.splice(0)));
  if (reg.users.length) await db.delete(user).where(inArray(user.id, reg.users.splice(0)));
});

async function mkPerformer() {
  const p = await createPerformer(ruOnly(), userId);
  reg.performers.push(p.id);
  return p.id;
}
async function mkDev() {
  const id = crypto.randomUUID();
  await db.insert(developers).values({ id, name: 'Dev' });
  reg.developers.push(id);
  return id;
}
async function mkClientProject() {
  const cid = crypto.randomUUID();
  await db.insert(clients).values({ id: cid, name: 'C', curatorUserId: userId });
  reg.clients.push(cid);
  const pid = crypto.randomUUID();
  await db.insert(projects).values({ id: pid, clientId: cid, curatorUserId: userId, name: 'P' });
  reg.projects.push(pid);
  return pid;
}

describe('softDeletePerformer (payroll-05e E)', () => {
  test('no active references → deleted_at set, updated_by stamped (E14)', async () => {
    const pid = await mkPerformer();
    await softDeletePerformer(pid, userId);
    const [row] = await db.select().from(performers).where(eq(performers.id, pid));
    expect(row.deletedAt).not.toBeNull();
    expect(row.updatedBy).toBe(userId);
  });

  test('active project_team_members reference → 422, NOT deleted (E15)', async () => {
    const pid = await mkPerformer();
    const projId = await mkClientProject();
    const devId = await mkDev();
    const ptmId = crypto.randomUUID();
    await db.insert(projectTeamMembers).values({
      id: ptmId,
      projectId: projId,
      devId,
      performerId: pid,
      curatorUserId: userId,
      startDate: '2026-01-01',
      rate: '100',
      rateType: 'monthly',
      rateCurrency: 'USD',
      rateEffectiveFrom: '2026-01-01',
    });
    reg.ptm.push(ptmId);
    await expect(softDeletePerformer(pid, userId)).rejects.toBeInstanceOf(ValidationError);
    const [row] = await db.select().from(performers).where(eq(performers.id, pid));
    expect(row.deletedAt).toBeNull();
  });

  test('monthly_entries reference → 422 (E16)', async () => {
    const pid = await mkPerformer();
    const projId = await mkClientProject();
    const devId = await mkDev();
    const aid = crypto.randomUUID();
    await db.insert(assignments).values({
      id: aid,
      projectId: projId,
      devId,
      role: 'eng',
      rateType: 'monthly',
      rate: '100',
      rateCurrency: 'USD',
      payoutCurrency: 'USD',
    });
    reg.assignments.push(aid);
    const meId = crypto.randomUUID();
    await db.insert(monthlyEntries).values({
      id: meId,
      month: '2026-01-01',
      curatorUserId: userId,
      assignmentId: aid,
      devId,
      performerId: pid,
    });
    reg.monthlyEntries.push(meId);
    await expect(softDeletePerformer(pid, userId)).rejects.toBeInstanceOf(ValidationError);
    const [row] = await db.select().from(performers).where(eq(performers.id, pid));
    expect(row.deletedAt).toBeNull();
  });
});
