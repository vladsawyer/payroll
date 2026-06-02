import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import {
  type SeededUsers,
  seedDocTask,
  seedGraph,
  seedUsers,
  truncatePayments,
} from '../payments/__fixtures__/payments-fixtures';
import { listDocTasks } from './list';

/**
 * payroll-icw section E — list / audit read view. Curator sees only own (G-01);
 * docrole + fd see all (audit, rbac §2.1). `?month` (+ optional `dev_id`)
 * filters. Rows carry the joined developer name + camelCase edo fields/version.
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

async function seedTaskFor(opts: {
  curatorUserId: string;
  month?: string;
  task?: string | null;
  devName?: string;
}): Promise<{ devId: string }> {
  const graph = await seedGraph({
    curatorUserId: opts.curatorUserId,
    payoutCurrency: 'RUB',
    devName: opts.devName ?? 'Dev',
  });
  await seedDocTask({
    curatorUserId: opts.curatorUserId,
    devId: graph.devId,
    month: opts.month ?? MONTH,
    task: opts.task ?? null,
  });
  return { devId: graph.devId };
}

const asCuratorA = () => ({ id: users.curator, role: 'curator' as const });
const asCuratorB = () => ({ id: users.curator2, role: 'curator' as const });
const asDocrole = () => ({ id: users.fd, role: 'docrole' as const });
const asFd = () => ({ id: users.fd, role: 'fd' as const });

describe('listDocTasks', () => {
  test('E28: curator sees only own', async () => {
    await seedTaskFor({ curatorUserId: users.curator });
    await seedTaskFor({ curatorUserId: users.curator2 });
    const rows = await listDocTasks(asCuratorA(), { month: MONTH });
    expect(rows.length).toBe(1);
    expect(rows[0].curatorUserId).toBe(users.curator);
  });

  test('E29: docrole sees all curators', async () => {
    await seedTaskFor({ curatorUserId: users.curator });
    await seedTaskFor({ curatorUserId: users.curator2 });
    const rows = await listDocTasks(asDocrole(), { month: MONTH });
    expect(rows.length).toBe(2);
  });

  test('E30: fd sees all', async () => {
    await seedTaskFor({ curatorUserId: users.curator });
    await seedTaskFor({ curatorUserId: users.curator2 });
    const rows = await listDocTasks(asFd(), { month: MONTH });
    expect(rows.length).toBe(2);
  });

  test('E31: month filter', async () => {
    await seedTaskFor({ curatorUserId: users.curator, month: '2026-05-01' });
    await seedTaskFor({ curatorUserId: users.curator, month: '2026-06-01' });
    const rows = await listDocTasks(asFd(), { month: '2026-05-01' });
    expect(rows.length).toBe(1);
    expect(rows[0].month).toBe('2026-05-01');
  });

  test('E32: optional dev_id filter', async () => {
    const a = await seedTaskFor({ curatorUserId: users.curator });
    await seedTaskFor({ curatorUserId: users.curator });
    const rows = await listDocTasks(asFd(), { month: MONTH, devId: a.devId });
    expect(rows.length).toBe(1);
    expect(rows[0].devId).toBe(a.devId);
  });

  test('E33: rows include joined developer name + edo fields + version', async () => {
    await seedTaskFor({ curatorUserId: users.curator, devName: 'Алиса', task: 'акт' });
    const rows = await listDocTasks(asCuratorA(), { month: MONTH });
    expect(rows[0].devName).toBe('Алиса');
    expect(rows[0].edoSigned).toBe(false);
    expect(rows[0].edoSignedAt).toBeNull();
    expect(typeof rows[0].version).toBe('number');
    expect(rows[0].task).toBe('акт');
  });

  test('E_isolation: curator B sees nothing of A', async () => {
    await seedTaskFor({ curatorUserId: users.curator });
    const rows = await listDocTasks(asCuratorB(), { month: MONTH });
    expect(rows.length).toBe(0);
  });
});
