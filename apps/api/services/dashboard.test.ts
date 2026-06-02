import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { getDashboard } from './dashboard';
import {
  type SeededUsers,
  seedDocTask,
  seedEntry,
  seedGraph,
  seedSplit,
  seedUsers,
  truncatePayments,
} from './payments/__fixtures__/payments-fixtures';

/**
 * FD dashboard aggregates (F-31 / payroll-c85). `getDashboard` reads finance-wide
 * (no curator scope), so each test starts from a truncated payments graph.
 */

let users: SeededUsers;

beforeAll(async () => {
  await truncatePayments();
  users = await seedUsers();
});

afterAll(async () => {
  await truncatePayments();
  await users.cleanup();
});

beforeEach(async () => {
  await truncatePayments();
  users = await seedUsers();
});

const JUNE = '2026-06-01';
const MAY = '2026-05-01';

describe('byCurrency (payroll-c85 TDD #3,#4)', () => {
  test('SUM(amount) GROUP BY currency, scoped to month, ordered by currency', async () => {
    const g = await seedGraph({ curatorUserId: users.curator });
    await seedSplit({ graph: g, month: JUNE, currency: 'RUB', amount: '100.0000' });
    await seedSplit({ graph: g, month: JUNE, currency: 'RUB', amount: '50.5000' });
    await seedSplit({ graph: g, month: JUNE, currency: 'USD', amount: '10.0000' });
    await seedSplit({ graph: g, month: MAY, currency: 'RUB', amount: '999.0000' }); // out of range

    const res = await getDashboard('2026-06');
    expect(res.byCurrency).toEqual([
      { currency: 'RUB', total: '150.5000' },
      { currency: 'USD', total: '10.0000' },
    ]);
  });

  test('FD sees ALL splits (no curator filter)', async () => {
    const g1 = await seedGraph({ curatorUserId: users.curator });
    const g2 = await seedGraph({ curatorUserId: users.curator2 });
    await seedSplit({ graph: g1, month: JUNE, currency: 'RUB', amount: '100.0000' });
    await seedSplit({ graph: g2, month: JUNE, currency: 'RUB', amount: '200.0000' });

    const res = await getDashboard('2026-06');
    const rub = res.byCurrency.find((c) => c.currency === 'RUB');
    expect(rub?.total).toBe('300.0000'); // both curators' splits included
  });
});

describe('byStatus (payroll-c85 TDD #5,#6)', () => {
  test('always 5 statuses zero-filled in enum order', async () => {
    const g = await seedGraph({ curatorUserId: users.curator });
    await seedEntry({ curatorUserId: users.curator, graph: g, month: JUNE, status: 'ready' });
    // a second `ready` needs a distinct (month, curator, assignment) — new graph.
    const g2 = await seedGraph({ curatorUserId: users.curator });
    await seedEntry({ curatorUserId: users.curator, graph: g2, month: JUNE, status: 'ready' });
    const g3 = await seedGraph({ curatorUserId: users.curator });
    await seedEntry({ curatorUserId: users.curator, graph: g3, month: JUNE, status: 'paid' });

    const res = await getDashboard('2026-06');
    expect(res.byStatus.map((s) => s.status)).toEqual([
      'not_ready',
      'ready',
      'deferred',
      'payment_ready',
      'paid',
    ]);
    const counts = Object.fromEntries(res.byStatus.map((s) => [s.status, s.count]));
    expect(counts).toEqual({
      not_ready: 0,
      ready: 2,
      deferred: 0,
      payment_ready: 0,
      paid: 1,
    });
  });

  test('counts scoped to the queried month', async () => {
    const g = await seedGraph({ curatorUserId: users.curator });
    await seedEntry({ curatorUserId: users.curator, graph: g, month: JUNE, status: 'ready' });
    await seedEntry({ curatorUserId: users.curator, graph: g, month: MAY, status: 'paid' });

    const res = await getDashboard('2026-06');
    const total = res.byStatus.reduce((n, s) => n + s.count, 0);
    expect(total).toBe(1); // only the June entry
  });
});

describe('edoPending (payroll-c85 TDD #7,#8)', () => {
  test('only edo_signed=false AND performer edo_enabled=true for the month', async () => {
    // (a) unsigned + edo_enabled → INCLUDED
    const ga = await seedGraph({
      curatorUserId: users.curator,
      edoEnabled: true,
      devName: 'Alpha',
    });
    await seedSplit({ graph: ga, month: JUNE });
    await seedDocTask({
      curatorUserId: users.curator,
      devId: ga.devId,
      month: JUNE,
      edoSigned: false,
    });

    // (b) signed + edo_enabled → excluded
    const gb = await seedGraph({
      curatorUserId: users.curator,
      edoEnabled: true,
      devName: 'Bravo',
    });
    await seedSplit({ graph: gb, month: JUNE });
    await seedDocTask({
      curatorUserId: users.curator,
      devId: gb.devId,
      month: JUNE,
      edoSigned: true,
    });

    // (c) unsigned + NOT edo_enabled → excluded
    const gc = await seedGraph({
      curatorUserId: users.curator,
      edoEnabled: false,
      devName: 'Charlie',
    });
    await seedSplit({ graph: gc, month: JUNE });
    await seedDocTask({
      curatorUserId: users.curator,
      devId: gc.devId,
      month: JUNE,
      edoSigned: false,
    });

    // (d) unsigned + edo_enabled but a DIFFERENT month → excluded
    const gd = await seedGraph({
      curatorUserId: users.curator,
      edoEnabled: true,
      devName: 'Delta',
    });
    await seedSplit({ graph: gd, month: MAY });
    await seedDocTask({
      curatorUserId: users.curator,
      devId: gd.devId,
      month: MAY,
      edoSigned: false,
    });

    const res = await getDashboard('2026-06');
    expect(res.edoPending).toHaveLength(1);
    expect(res.edoPending[0].devName).toBe('Alpha');
    expect(res.edoPending[0].devId).toBe(ga.devId);
    expect(res.edoPending[0].edoSignedAt).toBeNull();
  });

  test('empty when nothing pending', async () => {
    const g = await seedGraph({ curatorUserId: users.curator, edoEnabled: true });
    await seedSplit({ graph: g, month: JUNE });
    await seedDocTask({
      curatorUserId: users.curator,
      devId: g.devId,
      month: JUNE,
      edoSigned: true,
    });

    const res = await getDashboard('2026-06');
    expect(res.edoPending).toEqual([]);
  });
});

describe('month defaulting (payroll-c85 TDD #9)', () => {
  test('omitted month → current month from injected now', async () => {
    const now = new Date(Date.UTC(2026, 5, 15)); // 2026-06-15
    const res = await getDashboard(undefined, now);
    expect(res.month).toBe('2026-06');
  });
});
