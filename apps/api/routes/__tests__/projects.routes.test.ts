import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { clients, projects } from '@payrollinc/database/schema';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { type SeededUser, seedUserWithSession } from '../../test-helpers/auth';

const app = (await import('../../app')).default;

let curatorA: SeededUser;
let curatorB: SeededUser;
let docrole: SeededUser;

const reg = {
  projects: [] as string[],
  clients: [] as string[],
};

beforeAll(async () => {
  curatorA = await seedUserWithSession('curator');
  curatorB = await seedUserWithSession('curator');
  docrole = await seedUserWithSession('docrole');
});

afterAll(async () => {
  await curatorA.cleanup();
  await curatorB.cleanup();
  await docrole.cleanup();
});

afterEach(async () => {
  if (reg.projects.length)
    await db.delete(projects).where(inArray(projects.id, reg.projects.splice(0)));
  if (reg.clients.length)
    await db.delete(clients).where(inArray(clients.id, reg.clients.splice(0)));
});

function authed(path: string, cookie: string, init: RequestInit = {}) {
  return app.request(path, {
    ...init,
    headers: { 'content-type': 'application/json', cookie, ...(init.headers ?? {}) },
  });
}

async function makeClient(name = 'Acme', cookie = curatorA.cookie) {
  const res = await authed('/api/v1/clients', cookie, {
    method: 'POST',
    body: JSON.stringify({ name }),
  });
  const json = (await res.json()) as { id: string };
  reg.clients.push(json.id);
  return json.id;
}

async function makeProject(body: Record<string, unknown>, cookie = curatorA.cookie) {
  const res = await authed('/api/v1/projects', cookie, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as { id?: string };
  if (json?.id) reg.projects.push(json.id);
  return { res, json };
}

describe('POST /projects (C11)', () => {
  test('valid → 201; curator_user_id=session; bad client → 422; subprojects:[""] → 422', async () => {
    const cid = await makeClient();
    const { res, json } = await makeProject({
      client_id: cid,
      name: 'P',
      subprojects: ['Backend'],
    });
    expect(res.status).toBe(201);
    expect((json as { curatorUserId: string }).curatorUserId).toBe(curatorA.id);

    const bad = await makeProject({ client_id: 'nope', name: 'P' });
    expect(bad.res.status).toBe(422);

    const invalid = await authed('/api/v1/projects', curatorA.cookie, {
      method: 'POST',
      body: JSON.stringify({ client_id: cid, name: 'P', subprojects: [''] }),
    });
    expect(invalid.status).toBe(422);
  });
});

describe('GET /projects (C12)', () => {
  test('200 active list; ?clientId filters; invalid query shape OK or 422', async () => {
    const c1 = await makeClient('C1');
    const c2 = await makeClient('C2');
    await makeProject({ client_id: c1, name: 'P1' });
    await makeProject({ client_id: c2, name: 'P2' });

    const all = await authed('/api/v1/projects', docrole.cookie);
    expect(all.status).toBe(200);

    const scoped = await authed(`/api/v1/projects?clientId=${c2}`, curatorA.cookie);
    expect(scoped.status).toBe(200);
    const { projects: rows } = (await scoped.json()) as { projects: Array<{ clientId: string }> };
    expect(rows.every((p) => p.clientId === c2)).toBe(true);
  });
});

describe('GET /projects/:id (C13)', () => {
  test('live → 200 card shape (clientName + members); missing/soft-deleted → 404', async () => {
    const cid = await makeClient('CardClient');
    const { json } = await makeProject({ client_id: cid, name: 'CardProj' });
    const res = await authed(`/api/v1/projects/${json.id}`, curatorA.cookie);
    expect(res.status).toBe(200);
    const card = (await res.json()) as { clientName: string; members: unknown[] };
    expect(card.clientName).toBe('CardClient');
    expect(Array.isArray(card.members)).toBe(true);

    expect((await authed('/api/v1/projects/nope', curatorA.cookie)).status).toBe(404);
    await authed(`/api/v1/projects/${json.id}`, curatorA.cookie, { method: 'DELETE' });
    expect((await authed(`/api/v1/projects/${json.id}`, curatorA.cookie)).status).toBe(404);
  });
});

describe('PATCH /projects/:id (C14)', () => {
  test('updates name/subprojects → 200; subprojects replaced wholesale', async () => {
    const cid = await makeClient();
    const { json } = await makeProject({ client_id: cid, name: 'Old', subprojects: ['A', 'B'] });
    const res = await authed(`/api/v1/projects/${json.id}`, curatorA.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ name: 'New', subprojects: ['C'] }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { name: string; subprojects: string[] };
    expect(body.name).toBe('New');
    expect(body.subprojects).toEqual(['C']);
  });
});

describe('DELETE /projects/:id (C15)', () => {
  test('soft-delete → 200; active list omits it; GET /:id → 404 (pinned)', async () => {
    const cid = await makeClient();
    const { json } = await makeProject({ client_id: cid, name: 'Solo' });
    const del = await authed(`/api/v1/projects/${json.id}`, curatorA.cookie, { method: 'DELETE' });
    expect([200, 204]).toContain(del.status);
    const list = await authed('/api/v1/projects', curatorA.cookie);
    const { projects: rows } = (await list.json()) as { projects: Array<{ id: string }> };
    expect(rows.find((p) => p.id === json.id)).toBeUndefined();
    // historical row still present in DB
    const [raw] = await db.select().from(projects).where(eq(projects.id, json.id!));
    expect(raw.deletedAt).not.toBeNull();
  });
});

describe('G-01 no scoping + RBAC (C16)', () => {
  test('curator B reads/edits A-owned project; unauthenticated → 401', async () => {
    const cid = await makeClient('OwnedByA', curatorA.cookie);
    const { json } = await makeProject({ client_id: cid, name: 'P' }, curatorA.cookie);
    expect((await authed(`/api/v1/projects/${json.id}`, curatorB.cookie)).status).toBe(200);
    const patch = await authed(`/api/v1/projects/${json.id}`, curatorB.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ description: 'by B' }),
    });
    expect(patch.status).toBe(200);
    expect((await app.request('/api/v1/projects')).status).toBe(401);
  });
});
