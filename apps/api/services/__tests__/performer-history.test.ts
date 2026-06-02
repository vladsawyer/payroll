import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  performerPersonalDataHistory,
  performers,
  user,
} from '@payrollinc/database/schema';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { createPerformer, updatePerformer } from '../performers';
import { diffPerformerHistory, listPerformerHistory } from '../performer-history';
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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('performer history + diff (payroll-05e D)', () => {
  test('after create + 2 PII updates → 3 rows newest-first, camelCased (D12)', async () => {
    const p = await createPerformer(ruOnly(), userId);
    reg.push(p.id);
    await sleep(5);
    const u1 = await updatePerformer(p.id, { fullName: 'Версия Два' }, p.version, userId);
    await sleep(5);
    await updatePerformer(p.id, { fullName: 'Версия Три' }, u1.version, userId);

    const hist = await listPerformerHistory(p.id);
    expect(hist.length).toBe(3);
    // newest first
    expect(+new Date(hist[0].savedAt)).toBeGreaterThanOrEqual(+new Date(hist[1].savedAt));
    // camelCase snapshot
    expect(hist[0].snapshot).toHaveProperty('fullName');
    expect(hist[0].snapshot.fullName).toBe('Версия Три');
  });

  test('diffPerformerHistory(from, to) returns the structured diff, changed flagged (D13)', async () => {
    const p = await createPerformer(ruOnly(), userId);
    reg.push(p.id);
    await sleep(5);
    await updatePerformer(p.id, { fullName: 'Изменённое Имя' }, p.version, userId);

    const hist = await listPerformerHistory(p.id);
    // hist[1] = oldest (create), hist[0] = newest
    const from = hist[1].id;
    const to = hist[0].id;
    const diff = await diffPerformerHistory(p.id, from, to);
    const changed = diff.filter((d) => d.changed).map((d) => d.field);
    expect(changed).toContain('full_name');
  });
});
