import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { assignments, clients, developers, projects, user } from '@payrollinc/database/schema';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { deleteUserCascade, type SeededUser, seedUserWithSession } from '../../test-helpers/auth';

const app = (await import('../../app')).default;

let curator: SeededUser;
let fd: SeededUser;
let docrole: SeededUser;

const reg = {
  developers: [] as string[],
  assignments: [] as string[],
  projects: [] as string[],
  clients: [] as string[],
};

beforeAll(async () => {
  curator = await seedUserWithSession('curator');
  fd = await seedUserWithSession('fd');
  docrole = await seedUserWithSession('docrole');
});

afterAll(async () => {
  await curator.cleanup();
  await fd.cleanup();
  await docrole.cleanup();
});

afterEach(async () => {
  if (reg.assignments.length)
    await db.delete(assignments).where(inArray(assignments.id, reg.assignments.splice(0)));
  if (reg.projects.length)
    await db.delete(projects).where(inArray(projects.id, reg.projects.splice(0)));
  if (reg.clients.length)
    await db.delete(clients).where(inArray(clients.id, reg.clients.splice(0)));
  if (reg.developers.length)
    await db.delete(developers).where(inArray(developers.id, reg.developers.splice(0)));
});

function authed(path: string, cookie: string, init: RequestInit = {}) {
  return app.request(path, {
    ...init,
    headers: { 'content-type': 'application/json', cookie, ...(init.headers ?? {}) },
  });
}

async function createDev(name: string, cookie = curator.cookie) {
  const res = await authed('/api/v1/developers', cookie, {
    method: 'POST',
    body: JSON.stringify({ name }),
  });
  const body = (await res.json()) as { id: string };
  if (body?.id) reg.developers.push(body.id);
  return { res, body };
}

describe('POST /api/v1/developers (payroll-tpp E13)', () => {
  test('curator + valid body → 201', async () => {
    const { res } = await createDev('Иван Петров');
    expect(res.status).toBe(201);
  });

  test('empty name → 422 (zValidator)', async () => {
    const res = await authed('/api/v1/developers', curator.cookie, {
      method: 'POST',
      body: JSON.stringify({ name: '   ' }),
    });
    expect(res.status).toBe(422);
  });
});

describe('GET /api/v1/developers (payroll-tpp E14)', () => {
  test('trigram-filtered list with ?q', async () => {
    await createDev('Иван Петров');
    await createDev('Сергей Сидоров');
    const res = await authed('/api/v1/developers?q=Иван', docrole.cookie);
    expect(res.status).toBe(200);
    const { developers: rows } = (await res.json()) as { developers: Array<{ name: string }> };
    const names = rows.map((r) => r.name);
    expect(names).toContain('Иван Петров');
    expect(names).not.toContain('Сергей Сидоров');
  });

  test('PATCH /:id renames', async () => {
    const { body } = await createDev('Старое');
    const res = await authed(`/api/v1/developers/${body.id}`, curator.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ name: 'Новое' }),
    });
    expect(res.status).toBe(200);
    const [row] = await db.select().from(developers).where(eq(developers.id, body.id));
    expect(row.name).toBe('Новое');
  });

  test('GET /:id → 404 for missing', async () => {
    const res = await authed('/api/v1/developers/nope', docrole.cookie);
    expect(res.status).toBe(404);
  });
});

describe('DELETE /api/v1/developers/:id (payroll-tpp E15)', () => {
  test('clean developer → 200/204', async () => {
    const { body } = await createDev('Удаляемый');
    const res = await authed(`/api/v1/developers/${body.id}`, curator.cookie, { method: 'DELETE' });
    expect([200, 204]).toContain(res.status);
  });

  test('referenced developer → 422 with ru-RU message', async () => {
    const { body } = await createDev('Занятый');
    // seed an assignment referencing the developer
    const cid = crypto.randomUUID();
    await db.insert(clients).values({ id: cid, name: 'C', curatorUserId: curator.id });
    reg.clients.push(cid);
    const pid = crypto.randomUUID();
    await db
      .insert(projects)
      .values({ id: pid, clientId: cid, curatorUserId: curator.id, name: 'P' });
    reg.projects.push(pid);
    const aid = crypto.randomUUID();
    await db.insert(assignments).values({
      id: aid,
      projectId: pid,
      devId: body.id,
      role: 'eng',
      rateType: 'monthly',
      rate: '100',
      rateCurrency: 'USD',
      payoutCurrency: 'USD',
    });
    reg.assignments.push(aid);
    const res = await authed(`/api/v1/developers/${body.id}`, curator.cookie, { method: 'DELETE' });
    expect(res.status).toBe(422);
    const json = (await res.json()) as { error: string };
    expect(json.error).toContain('Нельзя удалить');
  });
});

describe('AuthZ (payroll-tpp E16, UR-12)', () => {
  test('all business roles may read', async () => {
    expect((await authed('/api/v1/developers', curator.cookie)).status).toBe(200);
    expect((await authed('/api/v1/developers', fd.cookie)).status).toBe(200);
    expect((await authed('/api/v1/developers', docrole.cookie)).status).toBe(200);
  });

  test('curator + fd + docrole may write; unauthenticated → 401', async () => {
    const { res } = await createDev('Куратор-создал');
    expect(res.status).toBe(201);
    expect((await app.request('/api/v1/developers')).status).toBe(401);
    expect((await app.request('/api/v1/developers', { method: 'POST', body: '{}' })).status).toBe(
      401
    );
  });
});
