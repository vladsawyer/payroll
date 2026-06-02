import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  contractors,
  performerContracts,
  performers,
  user,
} from '@payrollinc/database/schema';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { ValidationError } from '../../lib/errors';
import { createContractor, softDeleteContractor } from '../contractors';

const reg = {
  performerContracts: [] as string[],
  contractors: [] as string[],
  performers: [] as string[],
  users: [] as string[],
};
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
  reg.users.push(userId);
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
  if (reg.users.length) await db.delete(user).where(inArray(user.id, reg.users.splice(0)));
});

async function mkContractor() {
  const c = await createContractor(
    { jurisdiction: 'RU', orgForm: 'ООО', companyName: 'ООО Ромашка' },
    userId
  );
  reg.contractors.push(c.id);
  return c.id;
}
async function mkPerformer() {
  const id = crypto.randomUUID();
  await db.insert(performers).values({ id });
  reg.performers.push(id);
  return id;
}

describe('softDeleteContractor (payroll-34e F)', () => {
  test('no references → sets deleted_at, stamps updated_by (F16)', async () => {
    const cid = await mkContractor();
    await softDeleteContractor(cid, userId);
    const [row] = await db.select().from(contractors).where(eq(contractors.id, cid));
    expect(row.deletedAt).not.toBeNull();
    expect(row.updatedBy).toBe(userId);
  });

  test('referenced by a performer_contracts row → 422, not deleted (F17)', async () => {
    const cid = await mkContractor();
    const pid = await mkPerformer();
    const pcId = crypto.randomUUID();
    await db.insert(performerContracts).values({
      id: pcId,
      performerId: pid,
      jurisdiction: 'RU',
      contractorId: cid,
      contractExists: true,
    });
    reg.performerContracts.push(pcId);
    await expect(softDeleteContractor(cid, userId)).rejects.toBeInstanceOf(ValidationError);
    const [row] = await db.select().from(contractors).where(eq(contractors.id, cid));
    expect(row.deletedAt).toBeNull();
  });
});
