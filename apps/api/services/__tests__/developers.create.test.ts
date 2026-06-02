import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { developers } from '@payrollinc/database/schema';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import {
  createDeveloper,
  getDeveloper,
  updateDeveloper,
} from '../developers';

const seededDevs: string[] = [];
const seededUsers: string[] = [];

async function seedUser(): Promise<string> {
  const { user } = await import('@payrollinc/database/schema');
  const id = crypto.randomUUID();
  await db.insert(user).values({
    id,
    name: 'Doc',
    email: `${id}@ex.test`,
    emailVerified: false,
    role: 'docrole',
  });
  seededUsers.push(id);
  return id;
}

let userId: string;
beforeEach(async () => {
  userId = await seedUser();
});

afterEach(async () => {
  if (seededDevs.length) await db.delete(developers).where(inArray(developers.id, seededDevs.splice(0)));
  if (seededUsers.length) {
    const { user } = await import('@payrollinc/database/schema');
    await db.delete(user).where(inArray(user.id, seededUsers.splice(0)));
  }
});

describe('createDeveloper (payroll-tpp A1)', () => {
  test('inserts a row; name set, updated_by stamped, deleted_at null', async () => {
    const dev = await createDeveloper({ name: 'Иван Петров' }, userId);
    seededDevs.push(dev.id);
    const [row] = await db.select().from(developers).where(eq(developers.id, dev.id));
    expect(row.name).toBe('Иван Петров');
    expect(row.updatedBy).toBe(userId);
    expect(row.deletedAt).toBeNull();
  });
});

describe('getDeveloper (payroll-tpp A2)', () => {
  test('returns the row for a live id', async () => {
    const dev = await createDeveloper({ name: 'Пётр' }, userId);
    seededDevs.push(dev.id);
    const got = await getDeveloper(dev.id);
    expect(got?.id).toBe(dev.id);
    expect(got?.name).toBe('Пётр');
  });

  test('returns undefined for a missing id', async () => {
    expect(await getDeveloper('does-not-exist')).toBeUndefined();
  });

  test('returns undefined for a soft-deleted id', async () => {
    const dev = await createDeveloper({ name: 'Удалён' }, userId);
    seededDevs.push(dev.id);
    await db.update(developers).set({ deletedAt: new Date() }).where(eq(developers.id, dev.id));
    expect(await getDeveloper(dev.id)).toBeUndefined();
  });
});

describe('updateDeveloper (payroll-tpp A3)', () => {
  test('renames and stamps updated_by (plain update, no version guard)', async () => {
    const dev = await createDeveloper({ name: 'Старое' }, userId);
    seededDevs.push(dev.id);
    const renamerId = await seedUser();
    const updated = await updateDeveloper(dev.id, { name: 'Новое Имя' }, renamerId);
    expect(updated.name).toBe('Новое Имя');
    expect(updated.updatedBy).toBe(renamerId);
  });
});
