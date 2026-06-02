import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import {
  performerPersonalDataHistory,
  performers,
} from '@payrollinc/database/schema';
import { inArray } from 'drizzle-orm';
import { db } from '../../db';
import { seedUserWithSession, type SeededUser } from '../../test-helpers/auth';
import { ruOnly } from '../../test-helpers/performers';

const app = (await import('../../app')).default;

let docrole: SeededUser;
let curator: SeededUser;
const reg: string[] = [];

beforeAll(async () => {
  docrole = await seedUserWithSession('docrole');
  curator = await seedUserWithSession('curator');
});

afterAll(async () => {
  await docrole.cleanup();
  await curator.cleanup();
});

afterEach(async () => {
  if (reg.length) {
    await db
      .delete(performerPersonalDataHistory)
      .where(inArray(performerPersonalDataHistory.performerId, reg));
    await db.delete(performers).where(inArray(performers.id, reg.splice(0)));
  }
});

function authed(path: string, cookie: string, init: RequestInit = {}) {
  return app.request(path, {
    ...init,
    headers: { 'content-type': 'application/json', cookie, ...(init.headers ?? {}) },
  });
}

async function create(body: object, cookie = docrole.cookie) {
  const res = await authed('/api/v1/performers', cookie, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  const json = (await res.json()) as { id?: string };
  if (json.id) reg.push(json.id);
  return { res, json };
}

describe('POST /api/v1/performers (payroll-05e G19/G20)', () => {
  test('valid camelCase body → 201, camelCase response, regDate round-trips ISO', async () => {
    const { res, json } = await create(ruOnly({ regDate: '2026-03-15' }));
    expect(res.status).toBe(201);
    const row = json as Record<string, unknown>;
    expect(row).toHaveProperty('fullName'); // camelCase, no snake_case leak
    expect(row).not.toHaveProperty('full_name');
    expect(row.regDate).toBe('2026-03-15');
  });

  test('invalid body (bad org_form enum) → 422 from zValidator', async () => {
    const res = await authed('/api/v1/performers', docrole.cookie, {
      method: 'POST',
      body: JSON.stringify({ orgForm: 'НЕ_ФОРМА' }),
    });
    expect(res.status).toBe(422);
  });
});

describe('AuthZ (payroll-05e G21)', () => {
  test('non-docrole → 403; unauthenticated → 401', async () => {
    expect((await authed('/api/v1/performers', curator.cookie)).status).toBe(403);
    expect((await app.request('/api/v1/performers')).status).toBe(401);
  });
});

describe('PATCH + DELETE (payroll-05e G22)', () => {
  test('PATCH round-trips version; conflict → 409', async () => {
    const { json } = await create(ruOnly());
    const id = (json as { id: string; version: number }).id;
    const version = (json as { version: number }).version;
    const ok = await authed(`/api/v1/performers/${id}`, docrole.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ fullName: 'Новое Имя', version }),
    });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { version: number }).version).toBe(version + 1);

    const conflict = await authed(`/api/v1/performers/${id}`, docrole.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ fullName: 'Снова', version }),
    });
    expect(conflict.status).toBe(409);
  });

  test('DELETE clean → 200; GET soft-deleted → 404', async () => {
    const { json } = await create(ruOnly());
    const id = (json as { id: string }).id;
    const del = await authed(`/api/v1/performers/${id}`, docrole.cookie, { method: 'DELETE' });
    expect([200, 204]).toContain(del.status);
    const get = await authed(`/api/v1/performers/${id}`, docrole.cookie);
    expect(get.status).toBe(404);
  });
});

describe('history + diff (payroll-05e G23)', () => {
  test('GET /:id/history newest-first; diff returns structured diff', async () => {
    const { json } = await create(ruOnly());
    const id = (json as { id: string; version: number }).id;
    const version = (json as { version: number }).version;
    await authed(`/api/v1/performers/${id}`, docrole.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ fullName: 'Вторая Версия', version }),
    });
    const histRes = await authed(`/api/v1/performers/${id}/history`, docrole.cookie);
    expect(histRes.status).toBe(200);
    const { history } = (await histRes.json()) as {
      history: Array<{ id: string; snapshot: { fullName: string } }>;
    };
    expect(history.length).toBe(2);
    expect(history[0].snapshot.fullName).toBe('Вторая Версия');

    const from = history[1].id;
    const to = history[0].id;
    const diffRes = await authed(
      `/api/v1/performers/${id}/history/diff?from=${from}&to=${to}`,
      docrole.cookie
    );
    expect(diffRes.status).toBe(200);
    const { diff } = (await diffRes.json()) as {
      diff: Array<{ field: string; changed: boolean }>;
    };
    expect(diff.find((d) => d.field === 'full_name')?.changed).toBe(true);
  });

  test('GET /:id 404 for missing', async () => {
    expect((await authed('/api/v1/performers/nope', docrole.cookie)).status).toBe(404);
  });
});
