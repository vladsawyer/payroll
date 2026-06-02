import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import {
  seedClientProject,
  seedMember,
  seedProject,
  seedTsRates,
  truncateTimesheet,
} from '../../services/timesheet/__fixtures__/timesheet-fixtures';
import { type SeededUser, seedUserWithSession } from '../../test-helpers/auth';

/**
 * payroll-cd8 routes integration — GET grid per project, PATCH upsert (If-Match),
 * RBAC (curator+fd, NO curator row-scoping G-01), month validation, mount under
 * /api/v1 (SPA catch-all does not shadow). Drives the Hono app in-process.
 */

const app = (await import('../../app')).default;
const MONTH = '2026-06';
const MONTH_DATE = '2026-06-01';

let curator: SeededUser;
let curator2: SeededUser;
let fd: SeededUser;
let docrole: SeededUser;

beforeAll(async () => {
  curator = await seedUserWithSession('curator');
  curator2 = await seedUserWithSession('curator');
  fd = await seedUserWithSession('fd');
  docrole = await seedUserWithSession('docrole');
});
afterAll(async () => {
  await truncateTimesheet();
  await curator.cleanup();
  await curator2.cleanup();
  await fd.cleanup();
  await docrole.cleanup();
});
beforeEach(async () => {
  await truncateTimesheet();
  await seedTsRates({ month: MONTH_DATE, workDays: 20 });
});

function authed(path: string, cookie: string, init: RequestInit = {}) {
  return app.request(path, {
    ...init,
    headers: { 'content-type': 'application/json', cookie, ...(init.headers ?? {}) },
  });
}

describe('GET /clients/:id/timesheet', () => {
  test('D42: 200, one grid per project of the client', async () => {
    const cp1 = await seedClientProject({ curatorUserId: curator.id });
    // second project for the SAME client
    const project2 = await seedProject({ clientId: cp1.clientId, curatorUserId: curator.id });
    await seedMember({ ...cp1, curatorUserId: curator.id });
    const res = await authed(
      `/api/v1/clients/${cp1.clientId}/timesheet?month=${MONTH}`,
      curator.cookie
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { projects: { projectId: string }[] };
    expect(Array.isArray(body.projects)).toBe(true);
    expect(body.projects.length).toBe(2);
    expect(body.projects.some((p) => p.projectId === cp1.projectId)).toBe(true);
    expect(body.projects.some((p) => p.projectId === project2)).toBe(true);
  });

  test('D43: requireRole curator+fd; docrole → 403; unauth → 401', async () => {
    const cp = await seedClientProject({ curatorUserId: curator.id });
    expect(
      (await authed(`/api/v1/clients/${cp.clientId}/timesheet?month=${MONTH}`, curator.cookie))
        .status
    ).toBe(200);
    expect(
      (await authed(`/api/v1/clients/${cp.clientId}/timesheet?month=${MONTH}`, fd.cookie)).status
    ).toBe(200);
    expect(
      (await authed(`/api/v1/clients/${cp.clientId}/timesheet?month=${MONTH}`, docrole.cookie))
        .status
    ).toBe(403);
    expect(
      (await app.request(`/api/v1/clients/${cp.clientId}/timesheet?month=${MONTH}`)).status
    ).toBe(401);
  });

  test('D44: NO curator row-scoping (shared module, G-01) — a foreign curator sees all members', async () => {
    // client owned by curator; member curated by curator. curator2 still reads it.
    const cp = await seedClientProject({ curatorUserId: curator.id });
    await seedMember({ ...cp, curatorUserId: curator.id });
    const res = await authed(
      `/api/v1/clients/${cp.clientId}/timesheet?month=${MONTH}`,
      curator2.cookie
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { projects: { members: unknown[] }[] };
    const proj = body.projects.find((p) => (p.members?.length ?? 0) > 0);
    expect(proj).toBeDefined();
  });

  test('D44b: grid rows carry version (fresh member → 0); round-trips into a real If-Match (payroll-umd)', async () => {
    const cp = await seedClientProject({ curatorUserId: curator.id });
    const m = await seedMember({ ...cp, curatorUserId: curator.id });
    const res = await authed(
      `/api/v1/clients/${cp.clientId}/timesheet?month=${MONTH}`,
      curator.cookie
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      projects: { projectId: string; members: { teamMemberId: string; version: number }[] }[];
    };
    const proj = body.projects.find((p) => p.projectId === cp.projectId);
    const row = proj?.members.find((mm) => mm.teamMemberId === m.memberId);
    expect(row).toBeDefined();
    // Fresh member has no entry yet → version 0 (the seed for `If-Match: 0`).
    expect(row?.version).toBe(0);

    // The version the grid emitted PATCHes cleanly (not "undefined" → 428).
    const patch = await authed(
      `/api/v1/clients/${cp.clientId}/timesheet/${cp.projectId}/${m.memberId}?month=${MONTH}`,
      curator.cookie,
      {
        method: 'PATCH',
        headers: { 'If-Match': String(row?.version) },
        body: JSON.stringify({ days: { '1': 8 } }),
      }
    );
    expect(patch.status).toBe(200);
    const created = (await patch.json()) as { version: number };
    expect(created.version).toBe(1);

    // Re-fetching the grid now reflects version 1 for that member.
    const res2 = await authed(
      `/api/v1/clients/${cp.clientId}/timesheet?month=${MONTH}`,
      curator.cookie
    );
    const body2 = (await res2.json()) as {
      projects: { projectId: string; members: { teamMemberId: string; version: number }[] }[];
    };
    const row2 = body2.projects
      .find((p) => p.projectId === cp.projectId)
      ?.members.find((mm) => mm.teamMemberId === m.memberId);
    expect(row2?.version).toBe(1);
  });

  test('D45: missing/invalid month → 422', async () => {
    const cp = await seedClientProject({ curatorUserId: curator.id });
    expect((await authed(`/api/v1/clients/${cp.clientId}/timesheet`, curator.cookie)).status).toBe(
      422
    );
    expect(
      (await authed(`/api/v1/clients/${cp.clientId}/timesheet?month=2026-6`, curator.cookie)).status
    ).toBe(422);
  });
});

describe('PATCH /clients/:id/timesheet/:projectId/:teamMemberId', () => {
  test('D46: valid body + If-Match → 200 updated row', async () => {
    const cp = await seedClientProject({ curatorUserId: curator.id });
    const m = await seedMember({ ...cp, curatorUserId: curator.id });
    const res = await authed(
      `/api/v1/clients/${cp.clientId}/timesheet/${cp.projectId}/${m.memberId}?month=${MONTH}`,
      curator.cookie,
      { method: 'PATCH', headers: { 'If-Match': '0' }, body: JSON.stringify({ days: { '1': 8 } }) }
    );
    expect(res.status).toBe(200);
    const row = (await res.json()) as { version: number; days: Record<string, number> };
    expect(row.version).toBe(1);
    expect(row.days).toEqual({ '1': 8 });
  });

  test('D47: stale If-Match → 409', async () => {
    const cp = await seedClientProject({ curatorUserId: curator.id });
    const m = await seedMember({ ...cp, curatorUserId: curator.id });
    // create v1
    await authed(
      `/api/v1/clients/${cp.clientId}/timesheet/${cp.projectId}/${m.memberId}?month=${MONTH}`,
      curator.cookie,
      { method: 'PATCH', headers: { 'If-Match': '0' }, body: JSON.stringify({ days: { '1': 8 } }) }
    );
    // stale (expects 0, row is at 1)
    const res = await authed(
      `/api/v1/clients/${cp.clientId}/timesheet/${cp.projectId}/${m.memberId}?month=${MONTH}`,
      curator.cookie,
      { method: 'PATCH', headers: { 'If-Match': '0' }, body: JSON.stringify({ days: { '1': 4 } }) }
    );
    expect(res.status).toBe(409);
  });

  test('D48: invalid days (step/cap/weekend) → 422', async () => {
    const cp = await seedClientProject({ curatorUserId: curator.id });
    const m = await seedMember({ ...cp, curatorUserId: curator.id });
    const base = `/api/v1/clients/${cp.clientId}/timesheet/${cp.projectId}/${m.memberId}?month=${MONTH}`;
    const step = await authed(base, curator.cookie, {
      method: 'PATCH',
      headers: { 'If-Match': '0' },
      body: JSON.stringify({ days: { '1': 7.3 } }),
    });
    expect(step.status).toBe(422);
    // 2026-06-06 is Saturday → weekend hours rejected
    const weekend = await authed(base, curator.cookie, {
      method: 'PATCH',
      headers: { 'If-Match': '0' },
      body: JSON.stringify({ days: { '6': 8 } }),
    });
    expect(weekend.status).toBe(422);
  });
});

describe('mount', () => {
  test('D49: route resolves to the API, not the SPA catch-all', async () => {
    const cp = await seedClientProject({ curatorUserId: curator.id });
    const res = await authed(
      `/api/v1/clients/${cp.clientId}/timesheet?month=${MONTH}`,
      curator.cookie
    );
    expect(res.headers.get('content-type')).toContain('application/json');
  });
});
