import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  performerPersonalDataHistory,
  performers,
  user,
} from '@payrollinc/database/schema';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { createPerformer, listPerformers } from '../performers';
import { ruOnly } from '../../test-helpers/performers';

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
  if (reg.length) {
    await db
      .delete(performerPersonalDataHistory)
      .where(inArray(performerPersonalDataHistory.performerId, reg));
    await db.delete(performers).where(inArray(performers.id, reg.splice(0)));
  }
  await db.delete(user).where(eq(user.id, userId));
});

async function mk(fullName: string) {
  const p = await createPerformer(ruOnly({ fullName }), userId);
  reg.push(p.id);
  return p;
}

describe('listPerformers — trigram + soft-delete (payroll-05e F)', () => {
  test('partial/fuzzy fragment of full_name returns the match (F17)', async () => {
    const target = await mk('Иван Петров');
    await mk('Сергей Сидоров');
    const rows = await listPerformers({ q: 'Петров' });
    expect(rows.map((r) => r.id)).toContain(target.id);
  });

  test('no q excludes soft-deleted; includeDeleted includes them (F18)', async () => {
    const live = await mk('Живой Исполнитель');
    const dead = await mk('Удалённый Исполнитель');
    await db.update(performers).set({ deletedAt: new Date() }).where(eq(performers.id, dead.id));

    const active = await listPerformers({});
    const activeIds = active.map((r) => r.id);
    expect(activeIds).toContain(live.id);
    expect(activeIds).not.toContain(dead.id);

    const all = await listPerformers({ includeDeleted: true });
    expect(all.map((r) => r.id)).toContain(dead.id);
  });
});
