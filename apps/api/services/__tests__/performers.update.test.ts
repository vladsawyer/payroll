import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  performerPersonalDataHistory,
  performers,
  user,
} from '@payrollinc/database/schema';
import { PERFORMER_SNAPSHOT_KEYS } from '@payrollinc/shared';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { ConflictError } from '../../lib/errors';
import { createPerformer, updatePerformer } from '../performers';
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

async function historyCount(performerId: string) {
  const rows = await db
    .select()
    .from(performerPersonalDataHistory)
    .where(eq(performerPersonalDataHistory.performerId, performerId));
  return rows.length;
}

async function mk() {
  const p = await createPerformer(ruOnly(), userId);
  reg.push(p.id);
  return p;
}

describe('updatePerformer — PII change detection (payroll-05e C, INV-42/43)', () => {
  test('a single PII field change → version bumped + exactly one new snapshot (C7)', async () => {
    const p = await mk();
    expect(await historyCount(p.id)).toBe(1);
    const updated = await updatePerformer(p.id, { fullName: 'Пётр Иванов' }, p.version, userId);
    expect(updated.version).toBe(p.version + 1);
    expect(await historyCount(p.id)).toBe(2);

    const latest = await db
      .select()
      .from(performerPersonalDataHistory)
      .where(eq(performerPersonalDataHistory.performerId, p.id));
    const newest = latest.sort((a, b) => +b.savedAt - +a.savedAt)[0];
    const snap = newest.snapshot as Record<string, unknown>;
    expect(Object.keys(snap)).toEqual([...PERFORMER_SNAPSHOT_KEYS]);
    expect(snap.full_name).toBe('Пётр Иванов');
  });

  test('changing ONLY work_email (non-PII) → no new snapshot (C8)', async () => {
    const p = await mk();
    await updatePerformer(p.id, { workEmail: 'new@example.com' }, p.version, userId);
    expect(await historyCount(p.id)).toBe(1);
  });

  test('toggling ONLY edo_enabled / dev_id → no new snapshot (C8)', async () => {
    const p = await mk();
    const u1 = await updatePerformer(p.id, { edoEnabled: true }, p.version, userId);
    expect(await historyCount(p.id)).toBe(1);
    await updatePerformer(p.id, { devId: null }, u1.version, userId);
    expect(await historyCount(p.id)).toBe(1);
  });

  test('a no-op update (same PII values) → no new snapshot (C9)', async () => {
    const p = await mk();
    await updatePerformer(p.id, { fullName: 'Иван Петров' }, p.version, userId);
    expect(await historyCount(p.id)).toBe(1);
  });

  test('stale version → ConflictError; row unchanged, no snapshot (C10)', async () => {
    const p = await mk();
    await expect(
      updatePerformer(p.id, { fullName: 'Не сохранится' }, p.version + 99, userId)
    ).rejects.toBeInstanceOf(ConflictError);
    expect(await historyCount(p.id)).toBe(1);
    const [row] = await db.select().from(performers).where(eq(performers.id, p.id));
    expect(row.fullName).toBe('Иван Петров');
    expect(row.version).toBe(p.version);
  });

  test('mixed update (one PII field + work_email) → exactly one snapshot (C11)', async () => {
    const p = await mk();
    await updatePerformer(
      p.id,
      { fullName: 'Смешанное', workEmail: 'mix@example.com' },
      p.version,
      userId
    );
    expect(await historyCount(p.id)).toBe(2);
  });
});
