import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { contractors, performerContracts, performers } from '@payrollinc/database/schema';
import { inArray } from 'drizzle-orm';
import { db } from '../../db';
import { type SeededUser, seedUserWithSession } from '../../test-helpers/auth';

const app = (await import('../../app')).default;

let docrole: SeededUser;
let curator: SeededUser;
let fd: SeededUser;

const reg = {
  performerContracts: [] as string[],
  contractors: [] as string[],
  performers: [] as string[],
};

beforeAll(async () => {
  docrole = await seedUserWithSession('docrole');
  curator = await seedUserWithSession('curator');
  fd = await seedUserWithSession('fd');
});

afterAll(async () => {
  await docrole.cleanup();
  await curator.cleanup();
  await fd.cleanup();
});

afterEach(async () => {
  if (reg.performerContracts.length)
    await db
      .delete(performerContracts)
      .where(inArray(performerContracts.id, reg.performerContracts.splice(0)));
  if (reg.contractors.length)
    await db.delete(contractors).where(inArray(contractors.id, reg.contractors.splice(0)));
  if (reg.performers.length)
    await db.delete(performers).where(inArray(performers.id, reg.performers.splice(0)));
});

function authed(path: string, cookie: string, init: RequestInit = {}) {
  return app.request(path, {
    ...init,
    headers: { 'content-type': 'application/json', cookie, ...(init.headers ?? {}) },
  });
}

async function createRu(name: string) {
  const res = await authed('/api/v1/contractors', docrole.cookie, {
    method: 'POST',
    body: JSON.stringify({ jurisdiction: 'RU', orgForm: 'ООО', companyName: name }),
  });
  const body = (await res.json()) as { id?: string };
  if (body.id) reg.contractors.push(body.id);
  return { res, body };
}

describe('POST /api/v1/contractors (payroll-34e G18)', () => {
  test('valid RU → 201 with displayName', async () => {
    const { res, body } = await createRu('ООО Ромашка');
    expect(res.status).toBe(201);
    expect((body as { displayName: string }).displayName).toBe('ООО Ромашка');
  });

  test('both blocks → 422 (union rejects)', async () => {
    const res = await authed('/api/v1/contractors', docrole.cookie, {
      method: 'POST',
      body: JSON.stringify({
        jurisdiction: 'RU',
        orgForm: 'ООО',
        companyName: 'X',
        usCompanyName: 'Y',
      }),
    });
    expect(res.status).toBe(422);
  });
});

describe('GET /api/v1/contractors (payroll-34e G19)', () => {
  test('jurisdiction + q filter', async () => {
    const { body: ru } = await createRu('ООО Поиск');
    const res = await authed('/api/v1/contractors?jurisdiction=RU&q=Поиск', docrole.cookie);
    expect(res.status).toBe(200);
    const { contractors: rows } = (await res.json()) as { contractors: Array<{ id: string }> };
    expect(rows.map((r) => r.id)).toContain((ru as { id: string }).id);
  });

  test('GET /:id → 404 for missing', async () => {
    expect((await authed('/api/v1/contractors/nope', docrole.cookie)).status).toBe(404);
  });
});

describe('DELETE /api/v1/contractors/:id (payroll-34e G20)', () => {
  test('referenced → 422 ru-RU message; clean → 200', async () => {
    const { body: refd } = await createRu('ООО Занятая');
    const cid = (refd as { id: string }).id;
    const pid = crypto.randomUUID();
    await db.insert(performers).values({ id: pid });
    reg.performers.push(pid);
    const pcId = crypto.randomUUID();
    await db.insert(performerContracts).values({
      id: pcId,
      performerId: pid,
      jurisdiction: 'RU',
      contractorId: cid,
      contractExists: true,
    });
    reg.performerContracts.push(pcId);
    const blocked = await authed(`/api/v1/contractors/${cid}`, docrole.cookie, {
      method: 'DELETE',
    });
    expect(blocked.status).toBe(422);
    expect(((await blocked.json()) as { error: string }).error).toContain('Нельзя удалить');

    const { body: clean } = await createRu('ООО Свободная');
    const okRes = await authed(
      `/api/v1/contractors/${(clean as { id: string }).id}`,
      docrole.cookie,
      {
        method: 'DELETE',
      }
    );
    expect([200, 204]).toContain(okRes.status);
  });
});

describe('AuthZ (payroll-34e G21)', () => {
  test('curator → 403; unauthenticated → 401', async () => {
    expect((await authed('/api/v1/contractors', curator.cookie)).status).toBe(403);
    expect((await app.request('/api/v1/contractors')).status).toBe(401);
  });

  test('fd can read but not write (payroll-bul)', async () => {
    // GET list + by-id: fd is allowed (split-dialog payer picker + summary filter).
    const { body: created } = await createRu('ООО ФД-чтение');
    const cid = (created as { id: string }).id;
    expect((await authed('/api/v1/contractors', fd.cookie)).status).toBe(200);
    expect((await authed(`/api/v1/contractors/${cid}`, fd.cookie)).status).toBe(200);

    // Writes stay docrole-only: fd → 403 on POST/PATCH/DELETE.
    const post = await authed('/api/v1/contractors', fd.cookie, {
      method: 'POST',
      body: JSON.stringify({ jurisdiction: 'RU', orgForm: 'ООО', companyName: 'ООО ФД-запись' }),
    });
    expect(post.status).toBe(403);
    expect(
      (
        await authed(`/api/v1/contractors/${cid}`, fd.cookie, {
          method: 'PATCH',
          body: JSON.stringify({ jurisdiction: 'RU', companyName: 'ООО ФД-патч' }),
        })
      ).status
    ).toBe(403);
    expect(
      (await authed(`/api/v1/contractors/${cid}`, fd.cookie, { method: 'DELETE' })).status
    ).toBe(403);
  });
});
