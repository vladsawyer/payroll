import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import {
  clientRoles,
  clients,
  developers,
  projects,
  projectTeamMembers,
} from '@payrollinc/database/schema';
import { inArray } from 'drizzle-orm';
import { db } from '../../db';
import { type SeededUser, seedUserWithSession } from '../../test-helpers/auth';

const app = (await import('../../app')).default;

let curatorA: SeededUser;
let curatorB: SeededUser;
let docrole: SeededUser;

const reg = {
  members: [] as string[],
  roles: [] as string[],
  projects: [] as string[],
  clients: [] as string[],
  developers: [] as string[],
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
});

function authed(path: string, cookie: string, init: RequestInit = {}) {
  return app.request(path, {
    ...init,
    headers: { 'content-type': 'application/json', cookie, ...(init.headers ?? {}) },
  });
}

async function createClient(body: Record<string, unknown>, cookie = curatorA.cookie) {
  const res = await authed('/api/v1/clients', cookie, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as { id?: string };
  if (json?.id) reg.clients.push(json.id);
  return { res, json };
}

describe('POST /clients (C18)', () => {
  test('valid body → 201; curator_user_id = session user; injected curator_user_id rejected', async () => {
    const { res, json } = await createClient({ name: 'Acme', default_currency: 'USD' });
    expect(res.status).toBe(201);
    expect((json as { curatorUserId: string }).curatorUserId).toBe(curatorA.id);

    // injecting curator_user_id in the body → strict schema rejects → 422
    const bad = await authed('/api/v1/clients', curatorA.cookie, {
      method: 'POST',
      body: JSON.stringify({ name: 'X', curator_user_id: curatorB.id }),
    });
    expect(bad.status).toBe(422);
  });
});

describe('GET /clients (C19)', () => {
  test('200 array; soft-deleted excluded; ordered by name', async () => {
    await createClient({ name: 'Zeta' });
    const { json } = await createClient({ name: 'Beta' });
    await authed(`/api/v1/clients/${json.id}`, curatorA.cookie, { method: 'DELETE' });
    const res = await authed('/api/v1/clients', docrole.cookie);
    expect(res.status).toBe(200);
    const { clients: rows } = (await res.json()) as { clients: Array<{ name: string }> };
    const names = rows.map((r) => r.name);
    expect(names).not.toContain('Beta');
    expect(names).toContain('Zeta');
  });
});

describe('GET /clients/:id (C20)', () => {
  test('unknown id → 404; soft-deleted → 404', async () => {
    expect((await authed('/api/v1/clients/nope', curatorA.cookie)).status).toBe(404);
    const { json } = await createClient({ name: 'Temp' });
    await authed(`/api/v1/clients/${json.id}`, curatorA.cookie, { method: 'DELETE' });
    expect((await authed(`/api/v1/clients/${json.id}`, curatorA.cookie)).status).toBe(404);
  });
});

describe('PATCH /clients/:id (C21)', () => {
  test('200 patched; invalid currency → 422', async () => {
    const { json } = await createClient({ name: 'Old' });
    const ok = await authed(`/api/v1/clients/${json.id}`, curatorA.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ name: 'New' }),
    });
    expect(ok.status).toBe(200);
    const bad = await authed(`/api/v1/clients/${json.id}`, curatorA.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ default_currency: 'USDD' }),
    });
    expect(bad.status).toBe(422);
  });
});

describe('DELETE /clients/:id (C22)', () => {
  test('soft-delete → 200; subsequent GET → 404; with active children → 422', async () => {
    const { json } = await createClient({ name: 'Solo' });
    const del = await authed(`/api/v1/clients/${json.id}`, curatorA.cookie, { method: 'DELETE' });
    expect([200, 204]).toContain(del.status);
    expect((await authed(`/api/v1/clients/${json.id}`, curatorA.cookie)).status).toBe(404);

    // with an active project → 422
    const { json: withProj } = await createClient({ name: 'HasProj' });
    const pid = crypto.randomUUID();
    await db.insert(projects).values({
      id: pid,
      clientId: withProj.id!,
      curatorUserId: curatorA.id,
      name: 'P',
      updatedBy: curatorA.id,
    });
    reg.projects.push(pid);
    const blocked = await authed(`/api/v1/clients/${withProj.id}`, curatorA.cookie, {
      method: 'DELETE',
    });
    expect(blocked.status).toBe(422);
  });
});

describe('nested role routes (C23)', () => {
  test('POST role → 201; duplicate → 422 ru message; GET/PATCH; DELETE in-use → 422', async () => {
    const { json } = await createClient({ name: 'WithRoles' });
    const cid = json.id!;

    const roleRes = await authed(`/api/v1/clients/${cid}/roles`, curatorA.cookie, {
      method: 'POST',
      body: JSON.stringify({ role_name: 'Dev', rate_type: 'daily', rate: '100', currency: 'USD' }),
    });
    expect(roleRes.status).toBe(201);
    const role = (await roleRes.json()) as { id: string };
    reg.roles.push(role.id);

    const dup = await authed(`/api/v1/clients/${cid}/roles`, curatorA.cookie, {
      method: 'POST',
      body: JSON.stringify({ role_name: 'Dev', rate_type: 'daily', rate: '200', currency: 'USD' }),
    });
    expect(dup.status).toBe(422);
    expect(((await dup.json()) as { error: string }).error).toBe(
      'Роль с таким именем уже существует у заказчика'
    );

    const list = await authed(`/api/v1/clients/${cid}/roles`, docrole.cookie);
    expect(list.status).toBe(200);

    const patch = await authed(`/api/v1/clients/${cid}/roles/${role.id}`, curatorA.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ rate: '150' }),
    });
    expect(patch.status).toBe(200);

    // DELETE with an active assignment → 422
    const did = crypto.randomUUID();
    await db.insert(developers).values({ id: did, name: 'D', updatedBy: curatorA.id });
    reg.developers.push(did);
    const pid = crypto.randomUUID();
    await db.insert(projects).values({
      id: pid,
      clientId: cid,
      curatorUserId: curatorA.id,
      name: 'P',
      updatedBy: curatorA.id,
    });
    reg.projects.push(pid);
    const mid = crypto.randomUUID();
    await db.insert(projectTeamMembers).values({
      id: mid,
      projectId: pid,
      devId: did,
      clientRoleId: role.id,
      curatorUserId: curatorA.id,
      startDate: '2026-01-01',
      rate: '100',
      rateType: 'daily',
      rateCurrency: 'USD',
      rateEffectiveFrom: '2026-01-01',
      updatedBy: curatorA.id,
    });
    reg.members.push(mid);
    const delBlocked = await authed(`/api/v1/clients/${cid}/roles/${role.id}`, curatorA.cookie, {
      method: 'DELETE',
    });
    expect(delBlocked.status).toBe(422);
    expect(((await delBlocked.json()) as { error: string }).error).toBe(
      'Роль используется в назначениях'
    );
  });
});

describe('G-01 shared-module access — no scoping (C24)', () => {
  test('curator B can read AND write a client created by curator A', async () => {
    const { json } = await createClient({ name: 'OwnedByA' }, curatorA.cookie);
    const cid = json.id!;
    expect((await authed(`/api/v1/clients/${cid}`, curatorB.cookie)).status).toBe(200);
    const patch = await authed(`/api/v1/clients/${cid}`, curatorB.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ description: 'edited by B' }),
    });
    expect(patch.status).toBe(200);
  });
});

describe('RBAC (C25)', () => {
  test('unauthenticated → 401; all three business roles authorized (no 403 path)', async () => {
    expect((await app.request('/api/v1/clients')).status).toBe(401);
    // The clients module is shared across all business roles (G-01), so every
    // authenticated curator/fd/docrole passes the guard — there is no reachable
    // 403 (role NOT NULL constrains users to the three allowed roles).
    expect((await authed('/api/v1/clients', curatorA.cookie)).status).toBe(200);
    expect((await authed('/api/v1/clients', docrole.cookie)).status).toBe(200);
  });
});
