import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import {
  contractors,
  performerContracts,
  performers,
} from '@payrollinc/database/schema';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { createContractor } from '../../services/contractors';
import { seedUserWithSession, type SeededUser } from '../../test-helpers/auth';

const app = (await import('../../app')).default;

let docrole: SeededUser;
let curator: SeededUser;

const reg = {
  performerContracts: [] as string[],
  contractors: [] as string[],
  performers: [] as string[],
};
let performerId: string;
let ruContractor: string;
let usContractor: string;

beforeAll(async () => {
  docrole = await seedUserWithSession('docrole');
  curator = await seedUserWithSession('curator');
});

afterAll(async () => {
  await docrole.cleanup();
  await curator.cleanup();
});

beforeEach(async () => {
  performerId = crypto.randomUUID();
  await db.insert(performers).values({ id: performerId });
  reg.performers.push(performerId);
  const ru = await createContractor(
    { jurisdiction: 'RU', orgForm: 'ООО', companyName: 'ООО RU' },
    docrole.id
  );
  reg.contractors.push(ru.id);
  ruContractor = ru.id;
  const us = await createContractor(
    { jurisdiction: 'US', usOrgForm: 'LLC', usCompanyName: 'US LLC' },
    docrole.id
  );
  reg.contractors.push(us.id);
  usContractor = us.id;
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

const base = () => `/api/v1/performers/${performerId}/contracts`;

async function post(body: object, cookie = docrole.cookie) {
  const res = await authed(base(), cookie, { method: 'POST', body: JSON.stringify(body) });
  const json = (await res.json()) as { id?: string };
  if (json.id) reg.performerContracts.push(json.id);
  return { res, json };
}

describe('POST contracts (payroll-1ho G15/G16)', () => {
  test('valid → 201; performerId from path not body', async () => {
    const { res, json } = await post({
      contractorId: ruContractor,
      jurisdiction: 'RU',
      contractExists: true,
      // a body performerId must be ignored
      performerId: 'SHOULD_BE_IGNORED',
    });
    expect(res.status).toBe(201);
    expect((json as { performerId: string }).performerId).toBe(performerId);
  });

  test('jurisdiction mismatch → 422', async () => {
    const res = await authed(base(), docrole.cookie, {
      method: 'POST',
      body: JSON.stringify({ contractorId: usContractor, jurisdiction: 'RU' }),
    });
    expect(res.status).toBe(422);
  });

  test('duplicate tuple → 422 (INV-6 message)', async () => {
    await post({ contractorId: ruContractor, jurisdiction: 'RU' });
    const dup = await authed(base(), docrole.cookie, {
      method: 'POST',
      body: JSON.stringify({ contractorId: ruContractor, jurisdiction: 'RU' }),
    });
    expect(dup.status).toBe(422);
    expect(((await dup.json()) as { error: string }).error).toContain('уже существует');
  });
});

describe('GET / PATCH / DELETE (payroll-1ho G17)', () => {
  test('GET returns only that performer contracts', async () => {
    await post({ contractorId: ruContractor, jurisdiction: 'RU' });
    const res = await authed(base(), docrole.cookie);
    expect(res.status).toBe(200);
    const { contracts } = (await res.json()) as { contracts: Array<{ displayName: string }> };
    expect(contracts.length).toBe(1);
    expect(contracts[0].displayName).toBe('ООО RU');
  });

  test('PATCH updates; DELETE is hard (row gone on re-GET)', async () => {
    const { json } = await post({ contractorId: ruContractor, jurisdiction: 'RU' });
    const id = (json as { id: string }).id;
    const patch = await authed(`${base()}/${id}`, docrole.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ contractExists: true }),
    });
    expect(patch.status).toBe(200);
    const [persisted] = await db
      .select()
      .from(performerContracts)
      .where(eq(performerContracts.id, id));
    expect(persisted.contractExists).toBe(true);

    const del = await authed(`${base()}/${id}`, docrole.cookie, { method: 'DELETE' });
    expect([200, 204]).toContain(del.status);
    const after = await authed(base(), docrole.cookie);
    const { contracts } = (await after.json()) as { contracts: Array<{ id: string }> };
    expect(contracts.find((x) => x.id === id)).toBeUndefined();
  });
});

describe('AuthZ + validation (payroll-1ho G18)', () => {
  test('non-docrole → 403; unauthenticated → 401; bad jurisdiction enum → 422', async () => {
    expect((await authed(base(), curator.cookie)).status).toBe(403);
    expect((await app.request(base())).status).toBe(401);
    const bad = await authed(base(), docrole.cookie, {
      method: 'POST',
      body: JSON.stringify({ contractorId: ruContractor, jurisdiction: 'EU' }),
    });
    expect(bad.status).toBe(422);
  });
});
