import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  clientRoles,
  clients,
  developers,
  projects,
  projectTeamMembers,
  user,
} from '@payrollinc/database/schema';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import type { ServiceError } from '../../lib/errors';
import { createClient } from '../clients';
import {
  createProject,
  getProject,
  getProjectCard,
  listProjects,
  softDeleteProject,
  updateProject,
} from '../projects';

const reg = {
  members: [] as string[],
  roles: [] as string[],
  projects: [] as string[],
  clients: [] as string[],
  developers: [] as string[],
  users: [] as string[],
};

async function seedUser(): Promise<string> {
  const uid = crypto.randomUUID();
  await db.insert(user).values({
    id: uid,
    name: 'Curator',
    email: `${uid}@ex.test`,
    emailVerified: false,
    role: 'curator',
  });
  reg.users.push(uid);
  return uid;
}

let userId: string;
beforeEach(async () => {
  userId = await seedUser();
});

afterEach(async () => {
  if (reg.members.length)
    await db
      .delete(projectTeamMembers)
      .where(inArray(projectTeamMembers.id, reg.members.splice(0)));
  if (reg.roles.length)
    await db.delete(clientRoles).where(inArray(clientRoles.id, reg.roles.splice(0)));
  if (reg.projects.length)
    await db.delete(projects).where(inArray(projects.id, reg.projects.splice(0)));
  if (reg.clients.length)
    await db.delete(clients).where(inArray(clients.id, reg.clients.splice(0)));
  if (reg.developers.length)
    await db.delete(developers).where(inArray(developers.id, reg.developers.splice(0)));
  if (reg.users.length) await db.delete(user).where(inArray(user.id, reg.users.splice(0)));
});

async function makeClient(name = 'Acme') {
  const c = await createClient({ name }, userId);
  reg.clients.push(c.id);
  return c;
}

async function seedDev(name = 'Dev'): Promise<string> {
  const did = crypto.randomUUID();
  await db.insert(developers).values({ id: did, name, updatedBy: userId });
  reg.developers.push(did);
  return did;
}

async function seedRole(clientId: string): Promise<string> {
  const rid = crypto.randomUUID();
  await db.insert(clientRoles).values({
    id: rid,
    clientId,
    roleName: 'Dev',
    rateType: 'daily',
    rate: '100',
    currency: 'USD',
    updatedBy: userId,
  });
  reg.roles.push(rid);
  return rid;
}

async function seedMember(
  projectId: string,
  opts: { deleted?: boolean; devName?: string; clientRoleId?: string } = {}
): Promise<string> {
  const did = await seedDev(opts.devName ?? 'Member');
  const mid = crypto.randomUUID();
  await db.insert(projectTeamMembers).values({
    id: mid,
    projectId,
    devId: did,
    clientRoleId: opts.clientRoleId ?? null,
    curatorUserId: userId,
    startDate: '2026-01-01',
    rate: '100',
    rateType: 'daily',
    rateCurrency: 'USD',
    rateEffectiveFrom: '2026-01-01',
    updatedBy: userId,
    ...(opts.deleted ? { deletedAt: new Date() } : {}),
  });
  reg.members.push(mid);
  return mid;
}

async function makeProject(clientId: string, extra: Record<string, unknown> = {}) {
  const p = await createProject({ client_id: clientId, name: 'P', ...extra }, userId);
  reg.projects.push(p.id);
  return p;
}

describe('createProject (B4)', () => {
  test('sets curator_user_id=self; persists subprojects jsonb verbatim; audit; deleted_at null', async () => {
    const c = await makeClient();
    const p = await createProject(
      { client_id: c.id, name: 'P', subprojects: ['Backend', 'Frontend'] },
      userId
    );
    reg.projects.push(p.id);
    expect(p.curatorUserId).toBe(userId);
    expect(p.subprojects).toEqual(['Backend', 'Frontend']);
    expect(p.updatedBy).toBe(userId);
    expect(p.deletedAt).toBeNull();
  });
});

describe('createProject FK guard (B5)', () => {
  test('missing client_id → 422; soft-deleted client → 422', async () => {
    let err: unknown;
    try {
      await createProject({ client_id: 'nope', name: 'P' }, userId);
    } catch (e) {
      err = e;
    }
    expect((err as ServiceError)?.status).toBe(422);

    const c = await makeClient('Dead');
    await db.update(clients).set({ deletedAt: new Date() }).where(eq(clients.id, c.id));
    let err2: unknown;
    try {
      await createProject({ client_id: c.id, name: 'P' }, userId);
    } catch (e) {
      err2 = e;
    }
    expect((err2 as ServiceError)?.status).toBe(422);
  });
});

describe('listProjects (B6)', () => {
  test('excludes soft-deleted; filters by clientId', async () => {
    const c1 = await makeClient('C1');
    const c2 = await makeClient('C2');
    const p1 = await makeProject(c1.id, { name: 'P1' });
    await makeProject(c2.id, { name: 'P2' });
    await softDeleteProject(p1.id, userId);

    const all = await listProjects();
    expect(all.find((p) => p.id === p1.id)).toBeUndefined();

    const scoped = await listProjects({ clientId: c2.id });
    expect(scoped.every((p) => p.clientId === c2.id)).toBe(true);
    expect(scoped.find((p) => p.id === p1.id)).toBeUndefined();
  });
});

describe('getProject (B7)', () => {
  test('live row; missing/soft-deleted → undefined', async () => {
    const c = await makeClient();
    const p = await makeProject(c.id);
    expect((await getProject(p.id))?.id).toBe(p.id);
    expect(await getProject('nope')).toBeUndefined();
    await softDeleteProject(p.id, userId);
    expect(await getProject(p.id)).toBeUndefined();
  });
});

describe('updateProject (B8)', () => {
  test('replaces subprojects wholesale; [] clears; no version path', async () => {
    const c = await makeClient();
    const p = await makeProject(c.id, { subprojects: ['A', 'B'] });
    const u1 = await updateProject(p.id, { subprojects: ['C'] }, userId);
    expect(u1?.subprojects).toEqual(['C']);
    const u2 = await updateProject(p.id, { subprojects: [] }, userId);
    expect(u2?.subprojects).toEqual([]);
    expect(u2?.updatedBy).toBe(userId);
    // No version column on projects.
    expect('version' in (u2 as Record<string, unknown>)).toBe(false);
  });
});

describe('softDeleteProject INV-37 (B9)', () => {
  test('drops out of lists but stays resolvable by id directly', async () => {
    const c = await makeClient();
    const p = await makeProject(c.id);
    await softDeleteProject(p.id, userId);
    expect((await listProjects()).find((x) => x.id === p.id)).toBeUndefined();
    expect((await listProjects({ clientId: c.id })).find((x) => x.id === p.id)).toBeUndefined();
    const [raw] = await db.select().from(projects).where(eq(projects.id, p.id));
    expect(raw.deletedAt).not.toBeNull();
  });
});

describe('getProjectCard (B10)', () => {
  test('returns project + client name + active member shells; excludes soft-deleted members', async () => {
    const c = await makeClient('CardClient');
    const p = await makeProject(c.id, { name: 'CardProj' });
    const role = await seedRole(c.id);
    await seedMember(p.id, { devName: 'Активный', clientRoleId: role });
    await seedMember(p.id, { devName: 'Удалённый', deleted: true });

    const card = await getProjectCard(p.id);
    expect(card?.id).toBe(p.id);
    expect(card?.clientName).toBe('CardClient');
    expect(card?.members.length).toBe(1);
    expect(card?.members[0].devName).toBe('Активный');
    expect(card?.members[0].clientRoleName).toBe('Dev');
  });

  test('zero-member project → empty member list; missing → undefined', async () => {
    const c = await makeClient();
    const p = await makeProject(c.id);
    const card = await getProjectCard(p.id);
    expect(card?.members).toEqual([]);
    expect(await getProjectCard('nope')).toBeUndefined();
  });
});
