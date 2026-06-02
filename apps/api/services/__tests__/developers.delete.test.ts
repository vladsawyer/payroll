import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  assignments,
  clients,
  developers,
  docTasks,
  monthlyEntries,
  projects,
  projectTeamMembers,
  user,
} from '@payrollinc/database/schema';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { ValidationError } from '../../lib/errors';
import { createDeveloper, softDeleteDeveloper } from '../developers';

// Cleanup registries (FK-safe order: leaf rows before masters).
const reg = {
  monthlyEntries: [] as string[],
  docTasks: [] as string[],
  assignments: [] as string[],
  ptm: [] as string[],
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
  if (reg.docTasks.length)
    await db.delete(docTasks).where(inArray(docTasks.id, reg.docTasks.splice(0)));
  if (reg.assignments.length)
    await db.delete(assignments).where(inArray(assignments.id, reg.assignments.splice(0)));
  if (reg.ptm.length)
    await db.delete(projectTeamMembers).where(inArray(projectTeamMembers.id, reg.ptm.splice(0)));
  if (reg.projects.length)
    await db.delete(projects).where(inArray(projects.id, reg.projects.splice(0)));
  if (reg.clients.length)
    await db.delete(clients).where(inArray(clients.id, reg.clients.splice(0)));
  if (reg.developers.length)
    await db.delete(developers).where(inArray(developers.id, reg.developers.splice(0)));
  if (reg.users.length) await db.delete(user).where(inArray(user.id, reg.users.splice(0)));
});

async function mkDev() {
  const d = await createDeveloper({ name: 'Dev' }, userId);
  reg.developers.push(d.id);
  return d.id;
}
async function mkClient() {
  const id = crypto.randomUUID();
  await db.insert(clients).values({ id, name: 'C', curatorUserId: userId });
  reg.clients.push(id);
  return id;
}
async function mkProject(clientId: string) {
  const id = crypto.randomUUID();
  await db.insert(projects).values({ id, clientId, curatorUserId: userId, name: 'P' });
  reg.projects.push(id);
  return id;
}
async function mkAssignment(projectId: string, devId: string) {
  const id = crypto.randomUUID();
  await db.insert(assignments).values({
    id,
    projectId,
    devId,
    role: 'eng',
    rateType: 'monthly',
    rate: '100',
    rateCurrency: 'USD',
    payoutCurrency: 'USD',
  });
  reg.assignments.push(id);
  return id;
}

describe('softDeleteDeveloper (payroll-tpp D)', () => {
  test('no references → sets deleted_at, stamps updated_by (D9)', async () => {
    const devId = await mkDev();
    await softDeleteDeveloper(devId, userId);
    const [row] = await db.select().from(developers).where(eq(developers.id, devId));
    expect(row.deletedAt).not.toBeNull();
    expect(row.updatedBy).toBe(userId);
  });

  test('referenced by an active assignment → 422, NOT soft-deleted (D10)', async () => {
    const devId = await mkDev();
    const cid = await mkClient();
    const pid = await mkProject(cid);
    await mkAssignment(pid, devId);
    await expect(softDeleteDeveloper(devId, userId)).rejects.toBeInstanceOf(ValidationError);
    const [row] = await db.select().from(developers).where(eq(developers.id, devId));
    expect(row.deletedAt).toBeNull();
  });

  test('referenced by monthly_entries.dev_id → 422 (D11)', async () => {
    const devId = await mkDev();
    const cid = await mkClient();
    const pid = await mkProject(cid);
    const aid = await mkAssignment(pid, devId);
    const meId = crypto.randomUUID();
    await db.insert(monthlyEntries).values({
      id: meId,
      month: '2026-01-01',
      curatorUserId: userId,
      assignmentId: aid,
      devId,
    });
    reg.monthlyEntries.push(meId);
    await expect(softDeleteDeveloper(devId, userId)).rejects.toBeInstanceOf(ValidationError);
    const [row] = await db.select().from(developers).where(eq(developers.id, devId));
    expect(row.deletedAt).toBeNull();
  });

  test('referenced by project_team_members → 422 (D12a)', async () => {
    const devId = await mkDev();
    const cid = await mkClient();
    const pid = await mkProject(cid);
    const ptmId = crypto.randomUUID();
    await db.insert(projectTeamMembers).values({
      id: ptmId,
      projectId: pid,
      devId,
      curatorUserId: userId,
      startDate: '2026-01-01',
      rate: '100',
      rateType: 'monthly',
      rateCurrency: 'USD',
      rateEffectiveFrom: '2026-01-01',
    });
    reg.ptm.push(ptmId);
    await expect(softDeleteDeveloper(devId, userId)).rejects.toBeInstanceOf(ValidationError);
    const [row] = await db.select().from(developers).where(eq(developers.id, devId));
    expect(row.deletedAt).toBeNull();
  });

  test('referenced by doc_tasks.dev_id → 422 (D12b)', async () => {
    const devId = await mkDev();
    const dtId = crypto.randomUUID();
    await db.insert(docTasks).values({
      id: dtId,
      month: '2026-01-01',
      curatorUserId: userId,
      devId,
    });
    reg.docTasks.push(dtId);
    await expect(softDeleteDeveloper(devId, userId)).rejects.toBeInstanceOf(ValidationError);
    const [row] = await db.select().from(developers).where(eq(developers.id, devId));
    expect(row.deletedAt).toBeNull();
  });
});
