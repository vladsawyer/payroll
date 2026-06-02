import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { assignments, clients, developers, docTasks, projects } from '@payrollinc/database/schema';
import { eq, sql } from 'drizzle-orm';
import { db } from '../../db';
import { type SeededUser, seedUserWithSession } from '../../test-helpers/auth';

/**
 * payroll-icw + payroll-58y route integration — RBAC + curator scope + curator
 * write path (422 task-before-ready) + DocRole form-docs + sign-edo, driven via
 * app.request with real Better-Auth session cookies. If-Match version header;
 * error→HTTP mapping 422/404/409/403/401/428.
 */

const app = (await import('../../app')).default;

const MONTH_Q = '2026-06';
const MONTH = '2026-06-01';

let curatorA: SeededUser;
let curatorB: SeededUser;
let fd: SeededUser;
let docrole: SeededUser;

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
});

async function truncate() {
  await db.execute(
    sql`TRUNCATE TABLE doc_tasks, assignments, projects, clients, developers RESTART IDENTITY CASCADE`
  );
}

/** Seed a developer + RUB assignment + a doc_task for a curator. Returns ids. */
async function seedTask(opts: {
  curatorUserId: string;
  task?: string | null;
  docReady?: 'not_ready' | 'ready';
  status?: 'pending' | 'done';
  edoSigned?: boolean;
  devName?: string;
}): Promise<{ id: string; devId: string }> {
  const devId = crypto.randomUUID();
  await db.insert(developers).values({
    id: devId,
    name: opts.devName ?? 'Dev',
    updatedBy: opts.curatorUserId,
  });
  const clientId = crypto.randomUUID();
  await db
    .insert(clients)
    .values({
      id: clientId,
      name: 'C',
      curatorUserId: opts.curatorUserId,
      updatedBy: opts.curatorUserId,
    });
  const projectId = crypto.randomUUID();
  await db.insert(projects).values({
    id: projectId,
    clientId,
    curatorUserId: opts.curatorUserId,
    name: 'P',
    updatedBy: opts.curatorUserId,
  });
  const assignmentId = crypto.randomUUID();
  await db.insert(assignments).values({
    id: assignmentId,
    projectId,
    devId,
    role: `R-${assignmentId.slice(0, 8)}`,
    rateType: 'monthly',
    rate: '100.0000',
    rateCurrency: 'RUB',
    payoutCurrency: 'RUB',
    updatedBy: opts.curatorUserId,
  });
  const id = crypto.randomUUID();
  await db.insert(docTasks).values({
    id,
    month: MONTH,
    curatorUserId: opts.curatorUserId,
    devId,
    task: opts.task ?? null,
    docReady: opts.docReady ?? 'not_ready',
    status: opts.status ?? 'pending',
    edoSigned: opts.edoSigned ?? false,
    updatedBy: opts.curatorUserId,
  });
  return { id, devId };
}

function authed(path: string, cookie: string, init: RequestInit = {}) {
  return app.request(path, {
    ...init,
    headers: { 'content-type': 'application/json', cookie, ...(init.headers ?? {}) },
  });
}
const body = (o: unknown) => JSON.stringify(o);

async function loadTask(id: string) {
  const [row] = await db.select().from(docTasks).where(eq(docTasks.id, id));
  return row;
}

// ============================================================================
// GET / — list / audit
// ============================================================================

describe('GET /doc-tasks', () => {
  test('curator sees only own; docrole + fd see all; unauth 401', async () => {
    await seedTask({ curatorUserId: curatorA.id });
    await seedTask({ curatorUserId: curatorB.id });

    const a = await authed(`/api/v1/doc-tasks?month=${MONTH_Q}`, curatorA.cookie);
    expect(a.status).toBe(200);
    const aBody = (await a.json()) as { docTasks: unknown[] };
    expect(aBody.docTasks.length).toBe(1);

    const dr = await authed(`/api/v1/doc-tasks?month=${MONTH_Q}`, docrole.cookie);
    expect(((await dr.json()) as { docTasks: unknown[] }).docTasks.length).toBe(2);

    const f = await authed(`/api/v1/doc-tasks?month=${MONTH_Q}`, fd.cookie);
    expect(((await f.json()) as { docTasks: unknown[] }).docTasks.length).toBe(2);

    const u = await app.request(`/api/v1/doc-tasks?month=${MONTH_Q}`);
    expect(u.status).toBe(401);
  });

  test('rows carry devName + edo fields; dev_id filter', async () => {
    const t = await seedTask({ curatorUserId: curatorA.id, devName: 'Алиса', task: 'акт' });
    await seedTask({ curatorUserId: curatorA.id });
    const res = await authed(
      `/api/v1/doc-tasks?month=${MONTH_Q}&dev_id=${t.devId}`,
      curatorA.cookie
    );
    const rows = ((await res.json()) as { docTasks: Array<Record<string, unknown>> }).docTasks;
    expect(rows.length).toBe(1);
    expect(rows[0].devName).toBe('Алиса');
    expect(rows[0].edoSigned).toBe(false);
    expect(rows[0].edoSignedAt).toBeNull();
  });
});

// ============================================================================
// PATCH /:id — curator write path
// ============================================================================

describe('PATCH /doc-tasks/:id (curator)', () => {
  test('curator sets task on own row → 200, version bumped', async () => {
    const { id } = await seedTask({ curatorUserId: curatorA.id });
    const res = await authed(`/api/v1/doc-tasks/${id}`, curatorA.cookie, {
      method: 'PATCH',
      headers: { 'If-Match': '1' },
      body: body({ task: 'подготовить акт' }),
    });
    expect(res.status).toBe(200);
    const row = (await res.json()) as { task: string; version: number };
    expect(row.task).toBe('подготовить акт');
    expect(row.version).toBe(2);
  });

  test('docReady→ready with empty task → 422 verbatim', async () => {
    const { id } = await seedTask({ curatorUserId: curatorA.id, task: null });
    const res = await authed(`/api/v1/doc-tasks/${id}`, curatorA.cookie, {
      method: 'PATCH',
      headers: { 'If-Match': '1' },
      body: body({ docReady: 'ready' }),
    });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Заполните задачу перед переключением doc_ready в ready'
    );
    expect((await loadTask(id)).docReady).toBe('not_ready');
  });

  test('curator cannot touch another curator’s row → 404', async () => {
    const { id } = await seedTask({ curatorUserId: curatorA.id });
    const res = await authed(`/api/v1/doc-tasks/${id}`, curatorB.cookie, {
      method: 'PATCH',
      headers: { 'If-Match': '1' },
      body: body({ task: 'hijack' }),
    });
    expect(res.status).toBe(404);
  });

  test('curator cannot write status (Zod strict → 422, status unchanged)', async () => {
    const { id } = await seedTask({ curatorUserId: curatorA.id });
    const res = await authed(`/api/v1/doc-tasks/${id}`, curatorA.cookie, {
      method: 'PATCH',
      headers: { 'If-Match': '1' },
      body: body({ status: 'done' }),
    });
    // The project's zValidator returns 422 (not 400) on a .strict() rejection.
    expect(res.status).toBe(422);
    expect((await loadTask(id)).status).toBe('pending');
  });

  test('stale version → 409 + current_state', async () => {
    const { id } = await seedTask({ curatorUserId: curatorA.id });
    const res = await authed(`/api/v1/doc-tasks/${id}`, curatorA.cookie, {
      method: 'PATCH',
      headers: { 'If-Match': '99' },
      body: body({ task: 'x' }),
    });
    expect(res.status).toBe(409);
    expect((await res.json()) as { current_state: unknown }).toHaveProperty('current_state');
  });

  test('missing If-Match → 428', async () => {
    const { id } = await seedTask({ curatorUserId: curatorA.id });
    const res = await authed(`/api/v1/doc-tasks/${id}`, curatorA.cookie, {
      method: 'PATCH',
      body: body({ task: 'x' }),
    });
    expect(res.status).toBe(428);
  });

  test('non-curator (docrole/fd) on PATCH → 403', async () => {
    const { id } = await seedTask({ curatorUserId: curatorA.id });
    for (const u of [docrole, fd]) {
      const res = await authed(`/api/v1/doc-tasks/${id}`, u.cookie, {
        method: 'PATCH',
        headers: { 'If-Match': '1' },
        body: body({ task: 'x' }),
      });
      expect(res.status).toBe(403);
    }
  });
});

// ============================================================================
// POST /:id/form-docs — DocRole
// ============================================================================

describe('POST /doc-tasks/:id/form-docs (docrole)', () => {
  test('happy: doc_ready=ready & non-empty task → status done', async () => {
    const { id } = await seedTask({
      curatorUserId: curatorA.id,
      task: 'акт',
      docReady: 'ready',
    });
    const res = await authed(`/api/v1/doc-tasks/${id}/form-docs`, docrole.cookie, {
      method: 'POST',
      headers: { 'If-Match': '1' },
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { status: string }).status).toBe('done');
  });

  test('doc_ready != ready → 422 verbatim; status unchanged', async () => {
    const { id } = await seedTask({ curatorUserId: curatorA.id, task: 'акт' });
    const res = await authed(`/api/v1/doc-tasks/${id}/form-docs`, docrole.cookie, {
      method: 'POST',
      headers: { 'If-Match': '1' },
    });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Куратор ещё не подготовил задачу (doc_ready != ready или пустой task)'
    );
    expect((await loadTask(id)).status).toBe('pending');
  });

  test('DocRole forms another curator’s task (not curator-scoped) → 200', async () => {
    const { id } = await seedTask({
      curatorUserId: curatorB.id,
      task: 'акт',
      docReady: 'ready',
    });
    const res = await authed(`/api/v1/doc-tasks/${id}/form-docs`, docrole.cookie, {
      method: 'POST',
      headers: { 'If-Match': '1' },
    });
    expect(res.status).toBe(200);
  });

  test('non-docrole (curator/fd) → 403', async () => {
    const { id } = await seedTask({
      curatorUserId: curatorA.id,
      task: 'акт',
      docReady: 'ready',
    });
    for (const u of [curatorA, fd]) {
      const res = await authed(`/api/v1/doc-tasks/${id}/form-docs`, u.cookie, {
        method: 'POST',
        headers: { 'If-Match': '1' },
      });
      expect(res.status).toBe(403);
    }
  });

  test('idempotent re-form on done → 409', async () => {
    const { id } = await seedTask({
      curatorUserId: curatorA.id,
      task: 'акт',
      docReady: 'ready',
    });
    const first = await authed(`/api/v1/doc-tasks/${id}/form-docs`, docrole.cookie, {
      method: 'POST',
      headers: { 'If-Match': '1' },
    });
    expect(first.status).toBe(200);
    const second = await authed(`/api/v1/doc-tasks/${id}/form-docs`, docrole.cookie, {
      method: 'POST',
      headers: { 'If-Match': '2' },
    });
    expect(second.status).toBe(409);
  });
});

// ============================================================================
// POST /:id/sign-edo — DocRole (payroll-58y)
// ============================================================================

describe('POST /doc-tasks/:id/sign-edo (docrole)', () => {
  test('B8: docrole, status=done → 200 edoSigned=true', async () => {
    const { id } = await seedTask({
      curatorUserId: curatorA.id,
      task: 'акт',
      docReady: 'ready',
      status: 'done',
    });
    const res = await authed(`/api/v1/doc-tasks/${id}/sign-edo`, docrole.cookie, {
      method: 'POST',
      headers: { 'If-Match': '1' },
    });
    expect(res.status).toBe(200);
    const row = (await res.json()) as { edoSigned: boolean; edoSignedAt: string };
    expect(row.edoSigned).toBe(true);
    expect(row.edoSignedAt).toBe(new Date().toISOString().slice(0, 10));
  });

  test('B9: status != done → 422 verbatim', async () => {
    const { id } = await seedTask({ curatorUserId: curatorA.id, status: 'pending' });
    const res = await authed(`/api/v1/doc-tasks/${id}/sign-edo`, docrole.cookie, {
      method: 'POST',
      headers: { 'If-Match': '1' },
    });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Нельзя подписать ЭДО до формирования документов (status != done)'
    );
  });

  test('B10/B11: curator → 403; fd → 403', async () => {
    const { id } = await seedTask({
      curatorUserId: curatorA.id,
      task: 'акт',
      docReady: 'ready',
      status: 'done',
    });
    for (const u of [curatorA, fd]) {
      const res = await authed(`/api/v1/doc-tasks/${id}/sign-edo`, u.cookie, {
        method: 'POST',
        headers: { 'If-Match': '1' },
      });
      expect(res.status).toBe(403);
    }
  });

  test('B12: missing If-Match → 428', async () => {
    const { id } = await seedTask({
      curatorUserId: curatorA.id,
      task: 'акт',
      docReady: 'ready',
      status: 'done',
    });
    const res = await authed(`/api/v1/doc-tasks/${id}/sign-edo`, docrole.cookie, {
      method: 'POST',
    });
    expect(res.status).toBe(428);
  });

  test('B13: 404 for unknown id', async () => {
    const res = await authed(
      `/api/v1/doc-tasks/00000000-0000-0000-0000-000000000000/sign-edo`,
      docrole.cookie,
      { method: 'POST', headers: { 'If-Match': '1' } }
    );
    expect(res.status).toBe(404);
  });
});
