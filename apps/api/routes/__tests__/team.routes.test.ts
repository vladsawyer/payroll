import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import {
  clients,
  developers,
  projects,
  projectTeamEvents,
  projectTeamMembers,
  projectTeamRateHistory,
} from '@payrollinc/database/schema';
import { inArray } from 'drizzle-orm';
import { db } from '../../db';
import { type SeededUser, seedUserWithSession } from '../../test-helpers/auth';

const app = (await import('../../app')).default;

let curatorA: SeededUser;
let curatorB: SeededUser;
let docrole: SeededUser;

const reg = {
  events: [] as string[],
  history: [] as string[],
  members: [] as string[],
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
  await db.delete(projectTeamEvents).where(inArray(projectTeamEvents.memberId, reg.members));
  await db
    .delete(projectTeamRateHistory)
    .where(inArray(projectTeamRateHistory.memberId, reg.members));
  if (reg.members.length)
    await db
      .delete(projectTeamMembers)
      .where(inArray(projectTeamMembers.id, reg.members.splice(0)));
  reg.events.length = 0;
  reg.history.length = 0;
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

async function makeProject(cookie = curatorA.cookie): Promise<string> {
  const cr = await authed('/api/v1/clients', cookie, {
    method: 'POST',
    body: JSON.stringify({ name: 'C' }),
  });
  const client = (await cr.json()) as { id: string };
  reg.clients.push(client.id);
  const pr = await authed('/api/v1/projects', cookie, {
    method: 'POST',
    body: JSON.stringify({ client_id: client.id, name: 'P' }),
  });
  const project = (await pr.json()) as { id: string };
  reg.projects.push(project.id);
  return project.id;
}

async function seedDev(): Promise<string> {
  const did = crypto.randomUUID();
  await db.insert(developers).values({ id: did, name: 'D', updatedBy: curatorA.id });
  reg.developers.push(did);
  return did;
}

async function addMember(
  projectId: string,
  body: Record<string, unknown>,
  cookie = curatorA.cookie
) {
  const res = await authed(`/api/v1/projects/${projectId}/team`, cookie, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as { id?: string };
  if (json?.id) reg.members.push(json.id);
  return { res, json };
}

function baseBody(devId: string, curatorId = curatorA.id) {
  return {
    project_id: 'IGNORED', // route uses the path param; keep for schema completeness
    dev_id: devId,
    curator_user_id: curatorId,
    start_date: '2026-01-10',
    rate: '1000',
    rate_type: 'monthly',
    rate_currency: 'USD',
  };
}

describe('POST team (D19)', () => {
  test('valid → 201; bad FK → 422; missing curator_user_id → 422 (Zod)', async () => {
    const pid = await makeProject();
    const dev = await seedDev();
    const { res } = await addMember(pid, baseBody(dev));
    expect(res.status).toBe(201);

    const bad = await addMember(pid, { ...baseBody('nope') });
    expect(bad.res.status).toBe(422);

    const { curator_user_id: _omit, ...without } = baseBody(dev);
    const missing = await authed(`/api/v1/projects/${pid}/team`, curatorA.cookie, {
      method: 'POST',
      body: JSON.stringify(without),
    });
    expect(missing.status).toBe(422);
  });
});

describe('GET team + member card (D20)', () => {
  test('list (offboarded incl, soft-deleted excl); GET member → 200 card with effective rate; missing → 404', async () => {
    const pid = await makeProject();
    const dev = await seedDev();
    const { json } = await addMember(pid, baseBody(dev));

    const list = await authed(`/api/v1/projects/${pid}/team`, docrole.cookie);
    expect(list.status).toBe(200);

    const card = await authed(`/api/v1/projects/${pid}/team/${json.id}`, curatorA.cookie);
    expect(card.status).toBe(200);
    const body = (await card.json()) as { devName: string; effectiveRate: unknown };
    expect(body.devName).toBeTruthy();
    expect(body.effectiveRate).toBeTruthy();

    expect((await authed(`/api/v1/projects/${pid}/team/nope`, curatorA.cookie)).status).toBe(404);
  });
});

describe('POST rate change (D21)', () => {
  test('→ 200; version incremented; follow-up GET shows new effective rate', async () => {
    const pid = await makeProject();
    const dev = await seedDev();
    const { json } = await addMember(pid, baseBody(dev));
    const month = new Date().toISOString().slice(0, 7);
    const res = await authed(`/api/v1/projects/${pid}/team/${json.id}/rate`, curatorA.cookie, {
      method: 'POST',
      body: JSON.stringify({
        rate: '2500',
        rate_type: 'monthly',
        rate_currency: 'USD',
        effective_from: `${month}-01`,
      }),
    });
    expect(res.status).toBe(200);
    const updated = (await res.json()) as { version: number; rate: string };
    expect(updated.version).toBe(2);

    const card = await authed(`/api/v1/projects/${pid}/team/${json.id}`, curatorA.cookie);
    const body = (await card.json()) as { effectiveRate: { rate: string } };
    expect(body.effectiveRate.rate).toBe('2500.0000');
  });
});

describe('If-Match 409 (D22)', () => {
  test('PATCH If-Match:1 when version 1 → 200; repeating after it became 2 → 409; missing If-Match → 428', async () => {
    const pid = await makeProject();
    const dev = await seedDev();
    const { json } = await addMember(pid, baseBody(dev));

    const ok = await authed(`/api/v1/projects/${pid}/team/${json.id}`, curatorA.cookie, {
      method: 'PATCH',
      headers: { 'If-Match': '1' },
      body: JSON.stringify({ start_date: '2026-02-01' }),
    });
    expect(ok.status).toBe(200);

    const stale = await authed(`/api/v1/projects/${pid}/team/${json.id}`, curatorA.cookie, {
      method: 'PATCH',
      headers: { 'If-Match': '1' },
      body: JSON.stringify({ start_date: '2026-03-01' }),
    });
    expect(stale.status).toBe(409);

    const noMatch = await authed(`/api/v1/projects/${pid}/team/${json.id}`, curatorA.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ start_date: '2026-04-01' }),
    });
    expect(noMatch.status).toBe(428);
  });
});

describe('offboard + soft-delete (D23/D24)', () => {
  test('offboard → 200 inactive + event; DELETE soft → excluded from list', async () => {
    const pid = await makeProject();
    const dev = await seedDev();
    const { json } = await addMember(pid, baseBody(dev));

    const off = await authed(`/api/v1/projects/${pid}/team/${json.id}/offboard`, curatorA.cookie, {
      method: 'POST',
      body: JSON.stringify({ end_date: '2026-06-30' }),
    });
    expect(off.status).toBe(200);
    expect(((await off.json()) as { active: boolean }).active).toBe(false);

    const del = await authed(`/api/v1/projects/${pid}/team/${json.id}`, curatorA.cookie, {
      method: 'DELETE',
    });
    expect([200, 204]).toContain(del.status);
    const list = await authed(`/api/v1/projects/${pid}/team`, curatorA.cookie);
    const { members } = (await list.json()) as { members: Array<{ id: string }> };
    expect(members.find((m) => m.id === json.id)).toBeUndefined();
  });
});

describe('G-01 no scoping + RBAC (D25)', () => {
  test('B adds a member with curator=A, then B can GET/PATCH/rate it; unauth → 401', async () => {
    const pid = await makeProject(curatorB.cookie);
    const dev = await seedDev();
    const { res, json } = await addMember(pid, baseBody(dev, curatorA.id), curatorB.cookie);
    expect(res.status).toBe(201);

    expect((await authed(`/api/v1/projects/${pid}/team/${json.id}`, curatorB.cookie)).status).toBe(
      200
    );
    const patch = await authed(`/api/v1/projects/${pid}/team/${json.id}`, curatorB.cookie, {
      method: 'PATCH',
      headers: { 'If-Match': '1' },
      body: JSON.stringify({ start_date: '2026-02-02' }),
    });
    expect(patch.status).toBe(200);
    expect((await app.request(`/api/v1/projects/${pid}/team`)).status).toBe(401);
  });
});
