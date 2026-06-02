import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import {
  assignments,
  clients,
  developers,
  monthlyEntries,
  projects,
  projectTeamMembers,
  user,
} from '@payrollinc/database/schema';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { deleteUserCascade, type SeededUser, seedUserWithSession } from '../../test-helpers/auth';

const app = (await import('../../app')).default;

let fd: SeededUser;
let curator: SeededUser;
let docrole: SeededUser;
// A target user the FD acts on (separate from the FD's own row).
let target: SeededUser;

// Track all guard-table rows created per test so cleanup is precise + FK-safe.
const seeded = {
  monthlyEntries: [] as string[],
  ptm: [] as string[],
  assignments: [] as string[],
  projects: [] as string[],
  clients: [] as string[],
  developers: [] as string[],
};

beforeAll(async () => {
  fd = await seedUserWithSession('fd');
  curator = await seedUserWithSession('curator');
  docrole = await seedUserWithSession('docrole');
});

afterAll(async () => {
  await fd.cleanup();
  await curator.cleanup();
  await docrole.cleanup();
});

beforeEach(async () => {
  target = await seedUserWithSession('docrole');
});

afterEach(async () => {
  // FK-safe teardown order: leaf rows first, then masters, then the user.
  if (seeded.monthlyEntries.length)
    await db
      .delete(monthlyEntries)
      .where(inArray(monthlyEntries.id, seeded.monthlyEntries.splice(0)));
  if (seeded.ptm.length)
    await db.delete(projectTeamMembers).where(inArray(projectTeamMembers.id, seeded.ptm.splice(0)));
  if (seeded.assignments.length)
    await db.delete(assignments).where(inArray(assignments.id, seeded.assignments.splice(0)));
  if (seeded.projects.length)
    await db.delete(projects).where(inArray(projects.id, seeded.projects.splice(0)));
  if (seeded.clients.length)
    await db.delete(clients).where(inArray(clients.id, seeded.clients.splice(0)));
  if (seeded.developers.length)
    await db.delete(developers).where(inArray(developers.id, seeded.developers.splice(0)));
  await deleteUserCascade(target.id);
});

function authed(path: string, cookie: string, init: RequestInit = {}) {
  return app.request(path, {
    ...init,
    headers: { 'content-type': 'application/json', cookie, ...(init.headers ?? {}) },
  });
}

describe('GET /api/v1/users (FD-only)', () => {
  test('FD → 200 list; curator → 403; docrole → 403; anon → 401', async () => {
    expect((await authed('/api/v1/users', fd.cookie)).status).toBe(200);
    expect((await authed('/api/v1/users', curator.cookie)).status).toBe(403);
    expect((await authed('/api/v1/users', docrole.cookie)).status).toBe(403);
    expect((await app.request('/api/v1/users')).status).toBe(401);
  });

  test('list items carry id,name,email,role,banned,createdAt', async () => {
    const res = await authed('/api/v1/users', fd.cookie);
    const { users } = (await res.json()) as { users: Array<Record<string, unknown>> };
    expect(users.length).toBeGreaterThan(0);
    const item = users[0];
    for (const k of ['id', 'name', 'email', 'role', 'banned', 'createdAt']) {
      expect(item).toHaveProperty(k);
    }
  });

  test('?q narrows the list to the matching user (reachable beyond the page cap)', async () => {
    // The dev DB holds hundreds of users, so a target can fall past the default
    // page. Search must locate it regardless of total count — and report a total.
    const res = await authed(`/api/v1/users?q=${encodeURIComponent(target.email)}`, fd.cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      users: Array<{ id: string; email: string }>;
      total: number;
    };
    expect(body.total).toBeGreaterThanOrEqual(1);
    expect(body.users.some((u) => u.id === target.id)).toBe(true);
    // Scoped: every returned row matches the query (no unrelated rows leak in).
    expect(body.users.every((u) => u.email.includes(target.email))).toBe(true);
  });

  test('invalid pagination params → 422', async () => {
    expect((await authed('/api/v1/users?limit=0', fd.cookie)).status).toBe(422);
    expect((await authed('/api/v1/users?offset=-1', fd.cookie)).status).toBe(422);
  });
});

describe('PATCH /api/v1/users/:id role', () => {
  test('FD changes role → 200, persisted; curator → 403', async () => {
    const res = await authed(`/api/v1/users/${target.id}`, fd.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ role: 'curator' }),
    });
    expect(res.status).toBe(200);
    const [u] = await db.select().from(user).where(eq(user.id, target.id));
    expect(u.role).toBe('curator');

    const forbidden = await authed(`/api/v1/users/${target.id}`, curator.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ role: 'fd' }),
    });
    expect(forbidden.status).toBe(403);
  });

  test('FD cannot self-demote (4xx); role unchanged', async () => {
    const res = await authed(`/api/v1/users/${fd.id}`, fd.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ role: 'curator' }),
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    const [u] = await db.select().from(user).where(eq(user.id, fd.id));
    expect(u.role).toBe('fd');
  });

  test('invalid enum → 422', async () => {
    const res = await authed(`/api/v1/users/${target.id}`, fd.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ role: 'boss' }),
    });
    expect(res.status).toBe(422);
  });
});

describe('PATCH ban/unban + session invalidation', () => {
  test('FD bans target → 200, banned=true; banned session rejected; unban restores', async () => {
    const res = await authed(`/api/v1/users/${target.id}`, fd.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ banned: true, banReason: 'нарушение' }),
    });
    expect(res.status).toBe(200);
    const [u] = await db.select().from(user).where(eq(user.id, target.id));
    expect(u.banned).toBe(true);
    expect(u.banReason).toBe('нарушение');

    // The banned user's existing session is rejected (admin plugin revokes it).
    const { auth } = await import('../../lib/auth');
    const sess = await auth.api.getSession({ headers: new Headers({ cookie: target.cookie }) });
    expect(sess).toBeNull();

    // Unban restores.
    const un = await authed(`/api/v1/users/${target.id}`, fd.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ banned: false }),
    });
    expect(un.status).toBe(200);
    const [u2] = await db.select().from(user).where(eq(user.id, target.id));
    expect(u2.banned ?? false).toBe(false);
  });

  test('FD cannot self-ban (4xx); FD stays active', async () => {
    const res = await authed(`/api/v1/users/${fd.id}`, fd.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ banned: true }),
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    const [u] = await db.select().from(user).where(eq(user.id, fd.id));
    expect(u.banned ?? false).toBe(false);
  });
});

describe('DELETE /api/v1/users/:id — soft-delete + 422 curator guard (G-04)', () => {
  const ru = 'Нельзя удалить: пользователь является куратором в активных записях';

  async function seedClient(curatorId: string) {
    const id = crypto.randomUUID();
    await db.insert(clients).values({ id, name: 'C', curatorUserId: curatorId });
    seeded.clients.push(id);
    return id;
  }
  async function seedProject(curatorId: string, clientId: string) {
    const id = crypto.randomUUID();
    await db.insert(projects).values({ id, clientId, curatorUserId: curatorId, name: 'P' });
    seeded.projects.push(id);
    return id;
  }
  async function seedDev() {
    const id = crypto.randomUUID();
    await db.insert(developers).values({ id, name: 'Dev' });
    seeded.developers.push(id);
    return id;
  }

  test('422 when curator in clients; not soft-deleted', async () => {
    await seedClient(target.id);
    const res = await authed(`/api/v1/users/${target.id}`, fd.cookie, { method: 'DELETE' });
    expect(res.status).toBe(422);
    expect((await res.json()) as { error: string }).toEqual({ error: ru });
    const [u] = await db.select().from(user).where(eq(user.id, target.id));
    expect(u.deletedAt).toBeNull();
    expect(u.banned ?? false).toBe(false);
  });

  test('422 when curator in projects', async () => {
    const cid = await seedClient(fd.id); // client curated by fd (not target)
    await seedProject(target.id, cid); // project curated by target
    const res = await authed(`/api/v1/users/${target.id}`, fd.cookie, { method: 'DELETE' });
    expect(res.status).toBe(422);
    const [u] = await db.select().from(user).where(eq(user.id, target.id));
    expect(u.deletedAt).toBeNull();
  });

  test('422 when curator in project_team_members', async () => {
    const cid = await seedClient(fd.id);
    const pid = await seedProject(fd.id, cid);
    const devId = await seedDev();
    const ptmId = crypto.randomUUID();
    await db.insert(projectTeamMembers).values({
      id: ptmId,
      projectId: pid,
      devId,
      curatorUserId: target.id,
      startDate: '2026-01-01',
      rate: '100',
      rateType: 'monthly',
      rateCurrency: 'USD',
      rateEffectiveFrom: '2026-01-01',
    });
    seeded.ptm.push(ptmId);
    const res = await authed(`/api/v1/users/${target.id}`, fd.cookie, { method: 'DELETE' });
    expect(res.status).toBe(422);
    const [u] = await db.select().from(user).where(eq(user.id, target.id));
    expect(u.deletedAt).toBeNull();
  });

  test('422 when curator in monthly_entries', async () => {
    const cid = await seedClient(fd.id);
    const pid = await seedProject(fd.id, cid);
    const devId = await seedDev();
    const aid = crypto.randomUUID();
    await db.insert(assignments).values({
      id: aid,
      projectId: pid,
      devId,
      role: 'eng',
      rateType: 'monthly',
      rate: '100',
      rateCurrency: 'USD',
      payoutCurrency: 'USD',
    });
    seeded.assignments.push(aid);
    const meId = crypto.randomUUID();
    await db.insert(monthlyEntries).values({
      id: meId,
      month: '2026-01-01',
      curatorUserId: target.id,
      assignmentId: aid,
      devId,
    });
    seeded.monthlyEntries.push(meId);
    const res = await authed(`/api/v1/users/${target.id}`, fd.cookie, { method: 'DELETE' });
    expect(res.status).toBe(422);
    const [u] = await db.select().from(user).where(eq(user.id, target.id));
    expect(u.deletedAt).toBeNull();
  });

  test('soft-deletes when unreferenced → 200, deleted_at set, banned=true', async () => {
    const res = await authed(`/api/v1/users/${target.id}`, fd.cookie, { method: 'DELETE' });
    expect(res.status).toBe(200);
    const [u] = await db.select().from(user).where(eq(user.id, target.id));
    expect(u.deletedAt).not.toBeNull(); // soft-deleted, row still exists
    expect(u.banned).toBe(true); // sessions invalidated
  });

  test('soft-deleted user shows [Отключён] in the list', async () => {
    await authed(`/api/v1/users/${target.id}`, fd.cookie, { method: 'DELETE' });
    // Search by the target's (unique) email so the lookup is deterministic and
    // independent of how many users the shared dev DB holds (the row could
    // otherwise fall beyond the default page).
    const res = await authed(`/api/v1/users?q=${encodeURIComponent(target.email)}`, fd.cookie);
    const { users } = (await res.json()) as { users: Array<{ id: string; name: string }> };
    const row = users.find((x) => x.id === target.id);
    expect(row?.name).toContain('[Отключён]');
  });

  test('FD cannot self-delete (4xx)', async () => {
    const res = await authed(`/api/v1/users/${fd.id}`, fd.cookie, { method: 'DELETE' });
    expect(res.status).toBeGreaterThanOrEqual(400);
    const [u] = await db.select().from(user).where(eq(user.id, fd.id));
    expect(u.deletedAt).toBeNull();
  });

  test('curator/docrole calling DELETE → 403', async () => {
    expect(
      (await authed(`/api/v1/users/${target.id}`, curator.cookie, { method: 'DELETE' })).status
    ).toBe(403);
    expect(
      (await authed(`/api/v1/users/${target.id}`, docrole.cookie, { method: 'DELETE' })).status
    ).toBe(403);
  });
});
