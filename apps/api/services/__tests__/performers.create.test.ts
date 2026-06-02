import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  performerPersonalDataHistory,
  performers,
  user,
} from '@payrollinc/database/schema';
import { PERFORMER_SNAPSHOT_KEYS, performerToSnapshot } from '@payrollinc/shared';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { createPerformer } from '../performers';
import { both, ruOnly, usOnly } from '../../test-helpers/performers';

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

async function historyFor(performerId: string) {
  return db
    .select()
    .from(performerPersonalDataHistory)
    .where(eq(performerPersonalDataHistory.performerId, performerId));
}

describe('createPerformer + initial snapshot (payroll-05e B)', () => {
  test('inserts row AND exactly one history snapshot equal to performerToSnapshot(row) (B4)', async () => {
    const p = await createPerformer(ruOnly(), userId);
    reg.push(p.id);

    const hist = await historyFor(p.id);
    expect(hist.length).toBe(1);
    expect(hist[0].savedBy).toBe(userId);

    const [row] = await db.select().from(performers).where(eq(performers.id, p.id));
    const expected = performerToSnapshot(row as Record<string, unknown>);
    expect(hist[0].snapshot).toEqual(expected);
    expect(Object.keys(hist[0].snapshot as object)).toEqual([...PERFORMER_SNAPSHOT_KEYS]);
  });

  test('both() (RU + US simultaneously, FACT-013) persists both org forms (B5)', async () => {
    const p = await createPerformer(both(), userId);
    reg.push(p.id);
    const [row] = await db.select().from(performers).where(eq(performers.id, p.id));
    expect(row.orgForm).not.toBeNull();
    expect(row.usOrgForm).not.toBeNull();
  });

  test('usOnly() succeeds (US-only path) (B6)', async () => {
    const p = await createPerformer(usOnly(), userId);
    reg.push(p.id);
    const [row] = await db.select().from(performers).where(eq(performers.id, p.id));
    expect(row.orgForm).toBeNull();
    expect(row.usOrgForm).not.toBeNull();
  });
});
