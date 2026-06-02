import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { monthlyEntries } from '@payrollinc/database/schema';
import { eq } from 'drizzle-orm';
import { db } from '../../db';
import {
  type SeededUsers,
  seedDocTask,
  seedEntry,
  seedGraph,
  seedRates,
  seedUsers,
  truncatePayments,
} from './__fixtures__/payments-fixtures';
import { getBlockedReason, isRatesReady } from './guards';

/**
 * payroll-eg8 TDD — G-a `isRatesReady` (INV-23) and G-b `getBlockedReason`
 * (INV-25). Both pure & accept `db|tx`. isRatesReady returns `{ready, missing}`;
 * getBlockedReason returns the FIRST failing reason (contractor → performer → EDO).
 */

const MONTH = '2026-06-01';
let users: SeededUsers;

beforeAll(async () => {
  users = await seedUsers();
});
afterAll(async () => {
  await truncatePayments();
  await users.cleanup();
});
beforeEach(async () => {
  await truncatePayments();
});

async function loadEntry(id: string) {
  const [row] = await db.select().from(monthlyEntries).where(eq(monthlyEntries.id, id));
  return row;
}

// ---- B. isRatesReady (G-a / INV-23) ---------------------------------------

describe('isRatesReady', () => {
  test('B9: ready when work_days>0 and all needed currencies active', async () => {
    const g = await seedGraph({
      curatorUserId: users.curator,
      rateCurrency: 'USD',
      payoutCurrency: 'USD',
    });
    await seedRates({ month: MONTH, workDays: 20, currencies: { USD: { rate: '90' } } });
    const res = await isRatesReady(db, { id: g.assignmentId }, MONTH);
    expect(res.ready).toBe(true);
    expect(res.missing).toEqual([]);
  });

  test('B10: not ready when work_days=0 (or no rates row)', async () => {
    const g = await seedGraph({
      curatorUserId: users.curator,
      rateCurrency: 'USD',
      payoutCurrency: 'USD',
    });
    await seedRates({ month: MONTH, workDays: 0, currencies: { USD: { rate: '90' } } });
    const res = await isRatesReady(db, { id: g.assignmentId }, MONTH);
    expect(res.ready).toBe(false);
    expect(res.missing.some((m) => m.includes('work_days') || m.includes('дн'))).toBe(true);

    // no rates row at all → also not ready
    const g2 = await seedGraph({ curatorUserId: users.curator });
    const res2 = await isRatesReady(db, { id: g2.assignmentId }, '2026-09-01');
    expect(res2.ready).toBe(false);
  });

  test('B11: not ready when a non-RUB currency lacks a rate; lists it in missing', async () => {
    const g = await seedGraph({
      curatorUserId: users.curator,
      rateCurrency: 'USD',
      payoutCurrency: 'USD',
    });
    // work_days set but USD not activated
    await seedRates({ month: MONTH, workDays: 20, currencies: {} });
    const res = await isRatesReady(db, { id: g.assignmentId }, MONTH);
    expect(res.ready).toBe(false);
    expect(res.missing.some((m) => m.includes('USD'))).toBe(true);
  });

  test('B12: RUB-only assignment needs no currency rows; missing never lists RUB', async () => {
    const g = await seedGraph({
      curatorUserId: users.curator,
      rateCurrency: 'RUB',
      payoutCurrency: 'RUB',
    });
    await seedRates({ month: MONTH, workDays: 20, currencies: {} });
    const res = await isRatesReady(db, { id: g.assignmentId }, MONTH);
    expect(res.ready).toBe(true);
    expect(res.missing).toEqual([]);
  });
});

// ---- C. getBlockedReason (G-b / INV-25) -----------------------------------

describe('getBlockedReason', () => {
  test('C13: no contractor → «Не выбран плательщик»', async () => {
    const g = await seedGraph({ curatorUserId: users.curator, withContractor: false });
    const id = await seedEntry({ curatorUserId: users.curator, graph: g, month: MONTH });
    const entry = await loadEntry(id);
    expect(await getBlockedReason(db, entry)).toBe('Не выбран плательщик');
  });

  test('C14: no performer → «Не выбран получатель»', async () => {
    const g = await seedGraph({ curatorUserId: users.curator, withContractor: true });
    const id = await seedEntry({
      curatorUserId: users.curator,
      graph: g,
      month: MONTH,
      withPerformer: false,
    });
    const entry = await loadEntry(id);
    expect(await getBlockedReason(db, entry)).toBe('Не выбран получатель');
  });

  test('C15: EDO unsigned → «ЭДО не подписано»', async () => {
    const g = await seedGraph({ curatorUserId: users.curator, edoEnabled: true });
    const id = await seedEntry({ curatorUserId: users.curator, graph: g, month: MONTH });
    await seedDocTask({
      curatorUserId: users.curator,
      devId: g.devId,
      month: MONTH,
      edoSigned: false,
    });
    const entry = await loadEntry(id);
    expect(await getBlockedReason(db, entry)).toBe('ЭДО не подписано');
  });

  test('C16: all satisfied → null', async () => {
    const g = await seedGraph({ curatorUserId: users.curator, edoEnabled: true });
    const id = await seedEntry({ curatorUserId: users.curator, graph: g, month: MONTH });
    await seedDocTask({
      curatorUserId: users.curator,
      devId: g.devId,
      month: MONTH,
      edoSigned: true,
    });
    const entry = await loadEntry(id);
    expect(await getBlockedReason(db, entry)).toBeNull();

    // edo_enabled=false → no EDO requirement, null
    const g2 = await seedGraph({ curatorUserId: users.curator, edoEnabled: false });
    const id2 = await seedEntry({ curatorUserId: users.curator, graph: g2, month: MONTH });
    expect(await getBlockedReason(db, await loadEntry(id2))).toBeNull();
  });

  test('C17: precedence contractor → performer → EDO (first wins)', async () => {
    const g = await seedGraph({
      curatorUserId: users.curator,
      withContractor: false,
      edoEnabled: true,
    });
    const id = await seedEntry({
      curatorUserId: users.curator,
      graph: g,
      month: MONTH,
      withPerformer: false,
    });
    const entry = await loadEntry(id);
    // both contractor & performer missing → contractor message wins
    expect(await getBlockedReason(db, entry)).toBe('Не выбран плательщик');
  });
});
