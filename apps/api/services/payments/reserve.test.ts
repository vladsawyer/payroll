import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { db } from '../../db';
import {
  type SeededUsers,
  seedEntry,
  seedGraph,
  seedRates,
  seedUsers,
  truncatePayments,
} from './__fixtures__/payments-fixtures';
import { getReserve } from './reserve';

/**
 * payroll-3xp TDD — getReserve: outgoing (status=deferred in month) + incoming
 * (deferred_to_month=month), curator-scoped (G-01), amount at the SOURCE month.
 */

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

describe('getReserve', () => {
  test('E15/E16: a deferred entry is outgoing in source month, incoming in target month', async () => {
    await seedRates({ month: '2026-06-01', workDays: 20, currencies: { USD: { rate: '90' } } });
    const g = await seedGraph({
      curatorUserId: users.curator,
      rateType: 'monthly',
      rate: '1000',
      rateCurrency: 'USD',
      payoutCurrency: 'USD',
    });
    await seedEntry({
      curatorUserId: users.curator,
      graph: g,
      month: '2026-06-01',
      status: 'deferred',
      deferredToMonth: '2026-07-01',
      worked: '10',
    });

    const june = await getReserve(db, { curatorUserId: users.curator, month: '2026-06-01' });
    expect(june.outgoing.length).toBe(1);
    expect(june.incoming.length).toBe(0);
    expect(june.outgoing[0].source_month).toBe('2026-06-01');
    expect(june.outgoing[0].target_month).toBe('2026-07-01');
    expect(june.outgoing[0].developer).toBe('Dev');
    expect(june.outgoing[0].project).toBe('Proj');

    const july = await getReserve(db, { curatorUserId: users.curator, month: '2026-07-01' });
    expect(july.incoming.length).toBe(1);
    expect(july.outgoing.length).toBe(0);
    expect(july.incoming[0].source_month).toBe('2026-06-01');
    expect(july.incoming[0].target_month).toBe('2026-07-01');
  });

  test('E17: amount computed at the SOURCE month (differing per-month rates)', async () => {
    // June rate 1000/20*10 = 500 ; July rate would be 2000 — assert source (June).
    await seedRates({ month: '2026-06-01', workDays: 20, currencies: { USD: { rate: '90' } } });
    await seedRates({ month: '2026-07-01', workDays: 20, currencies: { USD: { rate: '90' } } });
    const g = await seedGraph({
      curatorUserId: users.curator,
      rateType: 'monthly',
      rate: '1000',
      rateCurrency: 'USD',
      payoutCurrency: 'USD',
      effectiveFrom: '2026-01-01',
    });
    await seedEntry({
      curatorUserId: users.curator,
      graph: g,
      month: '2026-06-01',
      status: 'deferred',
      deferredToMonth: '2026-07-01',
      worked: '10',
    });
    const july = await getReserve(db, { curatorUserId: users.curator, month: '2026-07-01' });
    expect(Number(july.incoming[0].amount)).toBe(500); // June calc, not July
  });

  test('E18: curator-scoped (G-01) — another curator’s deferred entries excluded', async () => {
    const gOther = await seedGraph({ curatorUserId: users.curator2 });
    await seedEntry({
      curatorUserId: users.curator2,
      graph: gOther,
      month: '2026-06-01',
      status: 'deferred',
      deferredToMonth: '2026-07-01',
    });
    const june = await getReserve(db, { curatorUserId: users.curator, month: '2026-06-01' });
    expect(june.outgoing.length).toBe(0);
    const july = await getReserve(db, { curatorUserId: users.curator, month: '2026-07-01' });
    expect(july.incoming.length).toBe(0);
  });

  test('E19: empty reserve → { incoming:[], outgoing:[] }', async () => {
    const res = await getReserve(db, { curatorUserId: users.curator, month: '2026-06-01' });
    expect(res).toEqual({ incoming: [], outgoing: [] });
  });
});
