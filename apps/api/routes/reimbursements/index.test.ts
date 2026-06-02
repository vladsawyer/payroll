import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { clients, developers, projects, reimbursements } from '@payrollinc/database/schema';
import { sql } from 'drizzle-orm';
import { db } from '../../db';
import { type SeededUser, seedUserWithSession } from '../../test-helpers/auth';

/**
 * payroll-9kq route integration — RBAC + curator scope + state machine + FD
 * actions + project tab, driving the Hono app in-process via app.request with a
 * real Better-Auth session cookie. Error→HTTP mapping: 422/404/409/403/401.
 */

const app = (await import('../../app')).default;

let curatorA: SeededUser;
let curatorB: SeededUser;
let fd: SeededUser;
let docrole: SeededUser;

let devId: string;
let projectId: string;
let projectQId: string;

beforeAll(async () => {
  curatorA = await seedUserWithSession('curator');
  curatorB = await seedUserWithSession('curator');
  fd = await seedUserWithSession('fd');
  docrole = await seedUserWithSession('docrole');
});
afterAll(async () => {
  await truncate();
  await curatorA.cleanup();
  await curatorB.cleanup();
  await fd.cleanup();
  await docrole.cleanup();
});
beforeEach(async () => {
  await truncate();
  await seedMasters();
});

async function truncate() {
  await db.execute(
    sql`TRUNCATE TABLE reimbursements, projects, clients, developers RESTART IDENTITY CASCADE`
  );
}

async function seedMasters() {
  const clientId = crypto.randomUUID();
  await db
    .insert(clients)
    .values({ id: clientId, name: 'C', curatorUserId: curatorA.id, updatedBy: curatorA.id });
  projectId = crypto.randomUUID();
  await db
    .insert(projects)
    .values({
      id: projectId,
      clientId,
      curatorUserId: curatorA.id,
      name: 'P',
      updatedBy: curatorA.id,
    });
  projectQId = crypto.randomUUID();
  await db
    .insert(projects)
    .values({
      id: projectQId,
      clientId,
      curatorUserId: curatorA.id,
      name: 'Q',
      updatedBy: curatorA.id,
    });
  devId = crypto.randomUUID();
  await db.insert(developers).values({ id: devId, name: 'D', updatedBy: curatorA.id });
}

function authed(path: string, cookie: string, init: RequestInit = {}) {
  return app.request(path, {
    ...init,
    headers: { 'content-type': 'application/json', cookie, ...(init.headers ?? {}) },
  });
}

const body = (o: unknown) => JSON.stringify(o);
const validCreate = () => ({
  dev_id: devId,
  project_id: projectId,
  category: 'flight',
  amount: '100.00',
  currency: 'RUB',
});

async function createAs(u: SeededUser, override: Record<string, unknown> = {}) {
  const res = await authed('/api/v1/reimbursements', u.cookie, {
    method: 'POST',
    body: body({ ...validCreate(), ...override }),
  });
  return res;
}

// ============================================================================
// POST create (av7 32/33)
// ============================================================================

describe('POST /reimbursements (av7)', () => {
  test('32: curator create → 201 pending; docrole → 403; unauth → 401', async () => {
    const res = await createAs(curatorA);
    expect(res.status).toBe(201);
    const row = (await res.json()) as { status: string };
    expect(row.status).toBe('pending');

    expect((await createAs(docrole)).status).toBe(403);
    expect(
      (await app.request('/api/v1/reimbursements', { method: 'POST', body: body(validCreate()) }))
        .status
    ).toBe(401);
  });

  test('33: category other without other_text → 422', async () => {
    const res = await createAs(curatorA, { category: 'other' });
    expect(res.status).toBe(422);
  });

  test('36b: fd POST create → 403 (curator-only)', async () => {
    expect((await createAs(fd)).status).toBe(403);
  });
});

// ============================================================================
// GET list + scope (av7 34/35)
// ============================================================================

describe('GET /reimbursements (av7 scope)', () => {
  test('34: curatorA sees only own; fd sees all', async () => {
    await createAs(curatorA);
    await createAs(curatorB);
    const a = (await (await authed('/api/v1/reimbursements', curatorA.cookie)).json()) as {
      reimbursements: unknown[];
    };
    expect(a.reimbursements.length).toBe(1);
    const all = (await (await authed('/api/v1/reimbursements', fd.cookie)).json()) as {
      reimbursements: unknown[];
    };
    expect(all.reimbursements.length).toBe(2);
  });

  test('35: GET /:id out-of-scope → 404; missing → 404', async () => {
    const created = (await (await createAs(curatorA)).json()) as { id: string };
    expect((await authed(`/api/v1/reimbursements/${created.id}`, curatorA.cookie)).status).toBe(
      200
    );
    expect((await authed(`/api/v1/reimbursements/${created.id}`, curatorB.cookie)).status).toBe(
      404
    );
    expect((await authed('/api/v1/reimbursements/nope', curatorA.cookie)).status).toBe(404);
  });

  test('39: invalid ?status=ready → 422 (INV-21, not a PG enum 500)', async () => {
    expect((await authed('/api/v1/reimbursements?status=ready', curatorA.cookie)).status).toBe(422);
    expect((await authed('/api/v1/reimbursements?status=sent', curatorA.cookie)).status).toBe(200);
  });
});

// ============================================================================
// PATCH / send (av7 36/37)
// ============================================================================

describe('PATCH + send (av7)', () => {
  test('36: PATCH non-editable status → 422; fd PATCH → 403', async () => {
    const created = (await (await createAs(curatorA)).json()) as { id: string; version: number };
    // send it → sent (non-editable)
    await authed(`/api/v1/reimbursements/${created.id}/send`, curatorA.cookie, {
      method: 'POST',
      body: body({ version: created.version }),
    });
    const patch = await authed(`/api/v1/reimbursements/${created.id}`, curatorA.cookie, {
      method: 'PATCH',
      body: body({ amount: '5.00' }),
    });
    expect(patch.status).toBe(422);
    // fd cannot PATCH (curator-only)
    expect(
      (
        await authed(`/api/v1/reimbursements/${created.id}`, fd.cookie, {
          method: 'PATCH',
          body: body({ amount: '5.00' }),
        })
      ).status
    ).toBe(403);
  });

  test('37: send happy → 200; stale version → 409; illegal-status → 422', async () => {
    const created = (await (await createAs(curatorA)).json()) as { id: string; version: number };
    const ok = await authed(`/api/v1/reimbursements/${created.id}/send`, curatorA.cookie, {
      method: 'POST',
      body: body({ version: created.version }),
    });
    expect(ok.status).toBe(200);
    // already sent → illegal transition 422
    const again = await authed(`/api/v1/reimbursements/${created.id}/send`, curatorA.cookie, {
      method: 'POST',
      body: body({ version: created.version + 1 }),
    });
    expect(again.status).toBe(422);

    // a fresh pending row, stale version → 409
    const c2 = (await (await createAs(curatorA)).json()) as { id: string; version: number };
    const stale = await authed(`/api/v1/reimbursements/${c2.id}/send`, curatorA.cookie, {
      method: 'POST',
      body: body({ version: c2.version + 9 }),
    });
    expect(stale.status).toBe(409);
  });
});

// ============================================================================
// DELETE (av7 38)
// ============================================================================

describe('DELETE (av7)', () => {
  test('38: delete pending → 200; non-pending → 422', async () => {
    const created = (await (await createAs(curatorA)).json()) as { id: string; version: number };
    expect(
      (await authed(`/api/v1/reimbursements/${created.id}`, curatorA.cookie, { method: 'DELETE' }))
        .status
    ).toBe(200);

    const c2 = (await (await createAs(curatorA)).json()) as { id: string; version: number };
    await authed(`/api/v1/reimbursements/${c2.id}/send`, curatorA.cookie, {
      method: 'POST',
      body: body({ version: c2.version }),
    });
    expect(
      (await authed(`/api/v1/reimbursements/${c2.id}`, curatorA.cookie, { method: 'DELETE' }))
        .status
    ).toBe(422);
  });
});

// ============================================================================
// FD endpoints (ubx 29-34)
// ============================================================================

async function sentRow(): Promise<{ id: string; version: number }> {
  const created = (await (await createAs(curatorA)).json()) as { id: string; version: number };
  const sent = (await (
    await authed(`/api/v1/reimbursements/${created.id}/send`, curatorA.cookie, {
      method: 'POST',
      body: body({ version: created.version }),
    })
  ).json()) as { id: string; version: number };
  return sent;
}

describe('FD endpoints (ubx)', () => {
  test('29: approve fd with charge_target → 200; without → 422; curator → 403', async () => {
    const r = await sentRow();
    const ok = await authed(`/api/v1/reimbursements/${r.id}/approve`, fd.cookie, {
      method: 'POST',
      body: body({ charge_target: 'project', version: r.version }),
    });
    expect(ok.status).toBe(200);

    const r2 = await sentRow();
    const missing = await authed(`/api/v1/reimbursements/${r2.id}/approve`, fd.cookie, {
      method: 'POST',
      body: body({ version: r2.version }),
    });
    expect(missing.status).toBe(422);

    const r3 = await sentRow();
    const asCurator = await authed(`/api/v1/reimbursements/${r3.id}/approve`, curatorA.cookie, {
      method: 'POST',
      body: body({ charge_target: 'project', version: r3.version }),
    });
    expect(asCurator.status).toBe(403);
  });

  test('30: reject fd → 200; curator → 403', async () => {
    const r = await sentRow();
    expect(
      (
        await authed(`/api/v1/reimbursements/${r.id}/reject`, fd.cookie, {
          method: 'POST',
          body: body({ version: r.version }),
        })
      ).status
    ).toBe(200);
    const r2 = await sentRow();
    expect(
      (
        await authed(`/api/v1/reimbursements/${r2.id}/reject`, curatorA.cookie, {
          method: 'POST',
          body: body({ version: r2.version }),
        })
      ).status
    ).toBe(403);
  });

  test('31: return fd with comment → 200; empty comment → 422; curator → 403', async () => {
    const r = await sentRow();
    expect(
      (
        await authed(`/api/v1/reimbursements/${r.id}/return`, fd.cookie, {
          method: 'POST',
          body: body({ return_comment: 'fix', version: r.version }),
        })
      ).status
    ).toBe(200);
    const r2 = await sentRow();
    expect(
      (
        await authed(`/api/v1/reimbursements/${r2.id}/return`, fd.cookie, {
          method: 'POST',
          body: body({ return_comment: '', version: r2.version }),
        })
      ).status
    ).toBe(422);
    const r3 = await sentRow();
    expect(
      (
        await authed(`/api/v1/reimbursements/${r3.id}/return`, curatorA.cookie, {
          method: 'POST',
          body: body({ return_comment: 'fix', version: r3.version }),
        })
      ).status
    ).toBe(403);
  });

  test('32: pay fd on approved → 200; on non-approved → 422; curator → 403', async () => {
    const r = await sentRow();
    const approved = (await (
      await authed(`/api/v1/reimbursements/${r.id}/approve`, fd.cookie, {
        method: 'POST',
        body: body({ charge_target: 'company', version: r.version }),
      })
    ).json()) as { version: number };
    expect(
      (
        await authed(`/api/v1/reimbursements/${r.id}/pay`, fd.cookie, {
          method: 'POST',
          body: body({ version: approved.version }),
        })
      ).status
    ).toBe(200);

    // non-approved → 422
    const r2 = await sentRow();
    expect(
      (
        await authed(`/api/v1/reimbursements/${r2.id}/pay`, fd.cookie, {
          method: 'POST',
          body: body({ version: r2.version }),
        })
      ).status
    ).toBe(422);

    // curator → 403
    const r3 = await sentRow();
    expect(
      (
        await authed(`/api/v1/reimbursements/${r3.id}/pay`, curatorA.cookie, {
          method: 'POST',
          body: body({ version: r3.version }),
        })
      ).status
    ).toBe(403);
  });

  test('33: charge-target fd status≠rejected → 200; rejected → 422; curator → 403', async () => {
    const r = await sentRow();
    expect(
      (
        await authed(`/api/v1/reimbursements/${r.id}/charge-target`, fd.cookie, {
          method: 'PATCH',
          body: body({ charge_target: 'project', version: r.version }),
        })
      ).status
    ).toBe(200);

    // reject then set charge_target → 422
    const r2 = await sentRow();
    const rejected = (await (
      await authed(`/api/v1/reimbursements/${r2.id}/reject`, fd.cookie, {
        method: 'POST',
        body: body({ version: r2.version }),
      })
    ).json()) as { version: number };
    expect(
      (
        await authed(`/api/v1/reimbursements/${r2.id}/charge-target`, fd.cookie, {
          method: 'PATCH',
          body: body({ charge_target: 'project', version: rejected.version }),
        })
      ).status
    ).toBe(422);

    // curator → 403
    const r3 = await sentRow();
    expect(
      (
        await authed(`/api/v1/reimbursements/${r3.id}/charge-target`, curatorA.cookie, {
          method: 'PATCH',
          body: body({ charge_target: 'project', version: r3.version }),
        })
      ).status
    ).toBe(403);
  });

  test('34: FD endpoint with stale version → 409', async () => {
    const r = await sentRow();
    expect(
      (
        await authed(`/api/v1/reimbursements/${r.id}/approve`, fd.cookie, {
          method: 'POST',
          body: body({ charge_target: 'project', version: r.version + 9 }),
        })
      ).status
    ).toBe(409);
  });
});

// ============================================================================
// Project tab (uwx 11-14)
// ============================================================================

describe('GET /reimbursements/project/:projectId (uwx)', () => {
  test('11/12: curator sees ALL curators on the project (scope OFF); fd same', async () => {
    await createAs(curatorA);
    await createAs(curatorB);
    const res = await authed(`/api/v1/reimbursement-projects/${projectId}`, curatorA.cookie);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { rows: { createdBy: string }[] };
    const creators = new Set(json.rows.map((r) => r.createdBy));
    expect(creators.has(curatorA.id)).toBe(true);
    expect(creators.has(curatorB.id)).toBe(true);

    const fdRes = await authed(`/api/v1/reimbursement-projects/${projectId}`, fd.cookie);
    expect(fdRes.status).toBe(200);
  });

  test('13: docrole → 403; unauth → 401', async () => {
    expect(
      (await authed(`/api/v1/reimbursement-projects/${projectId}`, docrole.cookie)).status
    ).toBe(403);
    expect((await app.request(`/api/v1/reimbursement-projects/${projectId}`)).status).toBe(401);
  });

  test('14: unknown projectId → 200 empty projection', async () => {
    const res = await authed('/api/v1/reimbursement-projects/does-not-exist', curatorA.cookie);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { rows: unknown[]; byCurator: unknown[]; totals: object };
    expect(json.rows).toEqual([]);
    expect(json.byCurator).toEqual([]);
    expect(json.totals).toEqual({});
  });
});
