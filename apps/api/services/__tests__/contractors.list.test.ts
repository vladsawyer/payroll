import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { contractors, user } from '@payrollinc/database/schema';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { createContractor, listContractors } from '../contractors';

const reg: string[] = [];
let userId: string;

beforeEach(async () => {
  userId = crypto.randomUUID();
  await db.insert(user).values({
    id: userId,
    name: 'Doc',
    email: `${userId}@ex.test`,
    emailVerified: false,
    role: 'docrole',
  });
});

afterEach(async () => {
  if (reg.length) await db.delete(contractors).where(inArray(contractors.id, reg.splice(0)));
  await db.delete(user).where(eq(user.id, userId));
});

async function mkRu(name: string) {
  const c = await createContractor(
    { jurisdiction: 'RU', orgForm: 'ООО', companyName: name },
    userId
  );
  reg.push(c.id);
  return c;
}
async function mkUs(name: string) {
  const c = await createContractor(
    { jurisdiction: 'US', usOrgForm: 'LLC', usCompanyName: name },
    userId
  );
  reg.push(c.id);
  return c;
}

describe('listContractors (payroll-34e E)', () => {
  test('jurisdiction filter returns only RU (E13)', async () => {
    const ru = await mkRu('ООО Ромашка');
    const us = await mkUs('Acme LLC');
    const rows = await listContractors({ jurisdiction: 'RU' });
    const ids = rows.map((r) => r.id);
    expect(ids).toContain(ru.id);
    expect(ids).not.toContain(us.id);
  });

  test('trigram search over the active-jurisdiction name column (E14)', async () => {
    const ru = await mkRu('ООО Ромашка');
    const us = await mkUs('Acme LLC');
    const ruHit = await listContractors({ q: 'Ромашка' });
    expect(ruHit.map((r) => r.id)).toContain(ru.id);
    const usHit = await listContractors({ q: 'Acme' });
    expect(usHit.map((r) => r.id)).toContain(us.id);
  });

  test('excludes soft-deleted by default; includeDeleted includes them (E15)', async () => {
    const live = await mkRu('ООО Живая');
    const dead = await mkRu('ООО Мёртвая');
    await db.update(contractors).set({ deletedAt: new Date() }).where(eq(contractors.id, dead.id));

    const active = await listContractors({});
    const activeIds = active.map((r) => r.id);
    expect(activeIds).toContain(live.id);
    expect(activeIds).not.toContain(dead.id);

    const all = await listContractors({ includeDeleted: true });
    const deadRow = all.find((r) => r.id === dead.id);
    expect(deadRow).toBeDefined();
    expect(deadRow?.displayName).toContain('[Отключён]');
  });
});
