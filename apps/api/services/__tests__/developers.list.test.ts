import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { developers, user } from '@payrollinc/database/schema';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { createDeveloper, listDevelopers } from '../developers';

const seededDevs: string[] = [];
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
  if (seededDevs.length)
    await db.delete(developers).where(inArray(developers.id, seededDevs.splice(0)));
  await db.delete(user).where(eq(user.id, userId));
});

async function mk(name: string) {
  const d = await createDeveloper({ name }, userId);
  seededDevs.push(d.id);
  return d;
}

describe('listDevelopers — trigram search (payroll-tpp C)', () => {
  test('partial name match returns the matching rows, excludes non-matches (C5)', async () => {
    await mk('Иван Петров');
    await mk('Пётр Иванов');
    await mk('Сергей Сидоров');
    const rows = await listDevelopers({ q: 'Иван' });
    const names = rows.map((r) => r.name);
    expect(names).toContain('Иван Петров');
    expect(names).toContain('Пётр Иванов');
    expect(names).not.toContain('Сергей Сидоров');
  });

  test('fuzzy/typo fragment still matches via trigram similarity (C6)', async () => {
    await mk('Сергей Сидоров');
    const rows = await listDevelopers({ q: 'Сидрова' });
    expect(rows.map((r) => r.name)).toContain('Сергей Сидоров');
  });

  test('no q → ordered by name, excludes soft-deleted; includeDeleted includes them (C8)', async () => {
    const a = await mk('Яков');
    const b = await mk('Анна');
    const deleted = await mk('Зет Удалённый');
    await db.update(developers).set({ deletedAt: new Date() }).where(eq(developers.id, deleted.id));

    const active = await listDevelopers({});
    const activeIds = active.map((r) => r.id);
    expect(activeIds).toContain(a.id);
    expect(activeIds).toContain(b.id);
    expect(activeIds).not.toContain(deleted.id);
    // alphabetical: Анна before Яков
    expect(activeIds.indexOf(b.id)).toBeLessThan(activeIds.indexOf(a.id));

    const all = await listDevelopers({ includeDeleted: true });
    expect(all.map((r) => r.id)).toContain(deleted.id);
  });
});
