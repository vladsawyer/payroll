import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import {
  type SeededFixtures,
  type SeededUsers,
  seedMasters,
  seedReimbursement,
  seedUsers,
  truncateReimbursements,
} from './__tests__/reimbursements-fixtures';
import { approveReimbursement, getProjectReimbursements } from './reimbursements';

/**
 * payroll-uwx TDD — project-tab read model. `getProjectReimbursements` is
 * UNSCOPED by curator (shared «Проекты» module, G-01): all curators on the
 * project are visible. Rows grouped by created_by (curator); per-status sums
 * grouped by currency (never cross-currency summed). Live read model.
 */

let users: SeededUsers;
let f: SeededFixtures;

beforeAll(async () => {
  await truncateReimbursements();
  users = await seedUsers();
});
afterAll(async () => {
  await truncateReimbursements();
  await users.cleanup();
});
beforeEach(async () => {
  await truncateReimbursements();
  f = { ...users, ...(await seedMasters(users)) };
});

/** Seed the canonical project graph: curatorA (2 RUB pending, 1 USD approved),
 *  curatorB (1 RUB sent, 1 RUB paid) on projectP, plus 1 row on projectQ. */
async function seedProjectGraph() {
  await seedReimbursement(f, {
    curator: f.curatorA,
    status: 'pending',
    amount: '100.0000',
    currency: 'RUB',
  });
  await seedReimbursement(f, {
    curator: f.curatorA,
    status: 'pending',
    amount: '50.0000',
    currency: 'RUB',
  });
  await seedReimbursement(f, {
    curator: f.curatorA,
    status: 'approved',
    amount: '20.0000',
    currency: 'USD',
    chargeTarget: 'project',
  });
  await seedReimbursement(f, {
    curator: f.curatorB,
    status: 'sent',
    amount: '300.0000',
    currency: 'RUB',
  });
  await seedReimbursement(f, {
    curator: f.curatorB,
    status: 'paid',
    amount: '70.0000',
    currency: 'RUB',
  });
  // a row on a DIFFERENT project (must NOT leak)
  await seedReimbursement(f, {
    curator: f.curatorA,
    status: 'pending',
    amount: '999.0000',
    currency: 'RUB',
    projectId: f.projectQId,
  });
}

describe('getProjectReimbursements (uwx)', () => {
  test('2: returns ALL curators on projectP (not curator-scoped)', async () => {
    await seedProjectGraph();
    const res = await getProjectReimbursements(f.curatorA, f.projectId);
    // 5 rows on projectP (curatorA: 3, curatorB: 2)
    expect(res.rows.length).toBe(5);
    const curators = new Set(res.rows.map((r) => r.createdBy));
    expect(curators.has(f.curatorA.id)).toBe(true);
    expect(curators.has(f.curatorB.id)).toBe(true);
  });

  test('3: curatorB gets the SAME full set (scope-independent)', async () => {
    await seedProjectGraph();
    const a = await getProjectReimbursements(f.curatorA, f.projectId);
    const b = await getProjectReimbursements(f.curatorB, f.projectId);
    expect(b.rows.length).toBe(a.rows.length);
  });

  test('4: fd gets the same full set', async () => {
    await seedProjectGraph();
    const res = await getProjectReimbursements(f.fd, f.projectId);
    expect(res.rows.length).toBe(5);
  });

  test('5: rows from projectQ excluded', async () => {
    await seedProjectGraph();
    const res = await getProjectReimbursements(f.curatorA, f.projectId);
    expect(res.rows.every((r) => r.projectId === f.projectId)).toBe(true);
  });

  test('6: byCurator grouping — one group per created_by, name resolves', async () => {
    await seedProjectGraph();
    const res = await getProjectReimbursements(f.curatorA, f.projectId);
    expect(res.byCurator.length).toBe(2);
    const alice = res.byCurator.find((g) => g.curatorUserId === f.curatorA.id);
    expect(alice?.curatorName).toBe('Alice');
    const bob = res.byCurator.find((g) => g.curatorUserId === f.curatorB.id);
    expect(bob?.curatorName).toBe('Bob');
  });

  test('7: per-status sums per currency (no cross-currency total, no float drift)', async () => {
    await seedProjectGraph();
    const res = await getProjectReimbursements(f.curatorA, f.projectId);
    // pending: curatorA 100 + 50 RUB = 150.0000, count 2
    expect(res.totals.pending.count).toBe(2);
    expect(res.totals.pending.amountByCurrency.RUB).toBe('150.0000');
    // approved: 20 USD (separate currency figure)
    expect(res.totals.approved.amountByCurrency.USD).toBe('20.0000');
    expect(res.totals.approved.amountByCurrency.RUB).toBeUndefined();
  });

  test('8: totals == aggregation across all curators == sum of byCurator groups', async () => {
    await seedProjectGraph();
    const res = await getProjectReimbursements(f.curatorA, f.projectId);
    // sent: only curatorB 300 RUB
    expect(res.totals.sent.amountByCurrency.RUB).toBe('300.0000');
    // paid: only curatorB 70 RUB
    expect(res.totals.paid.amountByCurrency.RUB).toBe('70.0000');
    const bob = res.byCurator.find((g) => g.curatorUserId === f.curatorB.id)!;
    expect(bob.statusSums.sent.amountByCurrency.RUB).toBe('300.0000');
    expect(bob.statusSums.paid.amountByCurrency.RUB).toBe('70.0000');
  });

  test('9: empty project → { rows:[], byCurator:[], totals:{} }', async () => {
    const res = await getProjectReimbursements(f.curatorA, f.projectId);
    expect(res.rows).toEqual([]);
    expect(res.byCurator).toEqual([]);
    expect(res.totals).toEqual({});
  });

  test('10: live read model — FD transition moves a row to the new status bucket', async () => {
    const id = await seedReimbursement(f, {
      curator: f.curatorA,
      status: 'sent',
      amount: '40.0000',
      currency: 'RUB',
      version: 1,
    });
    const before = await getProjectReimbursements(f.fd, f.projectId);
    expect(before.totals.sent.count).toBe(1);
    await approveReimbursement(f.fd, id, { charge_target: 'company', version: 1 });
    const after = await getProjectReimbursements(f.fd, f.projectId);
    expect(after.totals.sent).toBeUndefined();
    expect(after.totals.approved.count).toBe(1);
    expect(after.totals.approved.amountByCurrency.RUB).toBe('40.0000');
  });
});
