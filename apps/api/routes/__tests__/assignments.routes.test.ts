import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import {
  assignmentRateHistory,
  assignments,
  clients,
  developers,
  projects,
  user,
} from '@payrollinc/database/schema';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { type SeededUser, seedUserWithSession } from '../../test-helpers/auth';

/** payroll-tx7 route layer — status codes + 422 dup envelope + G-01 + INV-37. */

const app = (await import('../../app')).default;

let curator: SeededUser;
let fd: SeededUser;

const reg = {
  arh: [] as string[],
  assignments: [] as string[],
  projects: [] as string[],
  clients: [] as string[],
  developers: [] as string[],
};

let devId: string;
let projectId: string;

beforeAll(async () => {
  curator = await seedUserWithSession('curator');
  fd = await seedUserWithSession('fd');
});

afterAll(async () => {
  await curator.cleanup();
  await fd.cleanup();
});

beforeEach(async () => {
  devId = crypto.randomUUID();
  await db.insert(developers).values({ id: devId, name: 'D', updatedBy: curator.id });
  reg.developers.push(devId);
  const cid = crypto.randomUUID();
  await db.insert(clients).values({ id: cid, name: 'C', curatorUserId: curator.id });
  reg.clients.push(cid);
  projectId = crypto.randomUUID();
  await db
    .insert(projects)
    .values({ id: projectId, clientId: cid, curatorUserId: curator.id, name: 'P' });
  reg.projects.push(projectId);
});

afterEach(async () => {
  if (reg.arh.length)
    await db
      .delete(assignmentRateHistory)
      .where(inArray(assignmentRateHistory.id, reg.arh.splice(0)));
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

function validBody(extra: Record<string, unknown> = {}) {
  return JSON.stringify({
    dev_id: devId,
    project_id: projectId,
    role: 'Backend',
    rate_type: 'monthly',
    rate: '1000',
    rate_currency: 'USD',
    payout_currency: 'USD',
    ...extra,
  });
}

async function createViaApi(extra: Record<string, unknown> = {}, cookie = curator.cookie) {
  const res = await authed('/api/v1/assignments', cookie, {
    method: 'POST',
    body: validBody(extra),
  });
  const body = (await res.json()) as { id?: string };
  if (body?.id) {
    reg.assignments.push(body.id);
    reg.arh.push(
      ...(
        await db
          .select({ id: assignmentRateHistory.id })
          .from(assignmentRateHistory)
          .where(eq(assignmentRateHistory.assignmentId, body.id))
      ).map((r) => r.id)
    );
  }
  return { res, body };
}

describe('POST /api/v1/assignments (21)', () => {
  test('valid body → 201 and the created row', async () => {
    const { res, body } = await createViaApi();
    expect(res.status).toBe(201);
    expect(body.id).toBeTruthy();
  });

  test('duplicate body → 422 with «Назначение уже существует» envelope', async () => {
    await createViaApi();
    const res = await authed('/api/v1/assignments', curator.cookie, {
      method: 'POST',
      body: validBody(),
    });
    expect(res.status).toBe(422);
    const json = (await res.json()) as { error: string };
    expect(json.error).toBe('Назначение уже существует');
  });
});

describe('GET /api/v1/assignments (22 — G-01 + INV-37)', () => {
  test('returns active assignments unscoped; soft-deleted absent', async () => {
    const { body: a } = await createViaApi();
    const { body: b } = await createViaApi({ role: 'Frontend' });
    expect(a.id).toBeTruthy();
    expect(b.id).toBeTruthy();
    // soft-delete b
    await authed(`/api/v1/assignments/${b.id}`, curator.cookie, { method: 'DELETE' });

    // fd (a different role/user) can read the shared module (no curator scoping)
    const res = await authed('/api/v1/assignments', fd.cookie);
    expect(res.status).toBe(200);
    const { assignments: rows } = (await res.json()) as { assignments: Array<{ id: string }> };
    const ids = rows.map((r) => r.id);
    expect(ids).toContain(a.id as string);
    expect(ids).not.toContain(b.id as string);
  });
});

describe('zValidator rejects malformed bodies (23)', () => {
  test('empty role / missing dev_id / non-decimal rate → 422 before the service', async () => {
    const cases = [
      validBody({ role: '   ' }),
      JSON.stringify({
        project_id: projectId,
        role: 'X',
        rate_type: 'monthly',
        rate: '1',
        rate_currency: 'USD',
        payout_currency: 'USD',
      }),
      validBody({ rate: 'not-a-number' }),
    ];
    for (const body of cases) {
      const res = await authed('/api/v1/assignments', curator.cookie, { method: 'POST', body });
      expect(res.status).toBe(422);
    }
  });
});

describe('DELETE /api/v1/assignments/:id (24 — soft-delete)', () => {
  test('soft-deletes (row stays) then re-create of the same triple succeeds', async () => {
    const { body: a } = await createViaApi();
    const del = await authed(`/api/v1/assignments/${a.id}`, curator.cookie, { method: 'DELETE' });
    expect([200, 204]).toContain(del.status);
    // row still present with deleted_at set
    const [row] = await db.select().from(assignments).where(eq(assignments.id, a.id!));
    expect(row.deletedAt).not.toBeNull();
    // re-create the same triple → succeeds
    const { res } = await createViaApi();
    expect(res.status).toBe(201);
  });
});

describe('PATCH /api/v1/assignments/:id/rate (inline edit appends history)', () => {
  test('appends a history row and updates the rate', async () => {
    const { body: a } = await createViaApi({ rate: '1000' });
    const res = await authed(`/api/v1/assignments/${a.id}/rate`, curator.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ rate: '2000', rate_currency: 'USD', effective_from: '2026-09-01' }),
    });
    expect(res.status).toBe(200);
    const hist = await db
      .select()
      .from(assignmentRateHistory)
      .where(eq(assignmentRateHistory.assignmentId, a.id!));
    for (const h of hist) if (!reg.arh.includes(h.id)) reg.arh.push(h.id);
    expect(hist.length).toBe(2);
  });
});

describe('AuthZ', () => {
  test('unauthenticated → 401', async () => {
    expect((await app.request('/api/v1/assignments')).status).toBe(401);
  });
});
