import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { assignments, docTasks, monthlyEntries } from '@payrollinc/database/schema';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import {
  type GraphIds,
  type SeededUsers,
  seedEntry,
  seedGraph,
  seedUsers,
  truncatePayments,
} from '../payments/__fixtures__/payments-fixtures';
import { ensureDocTaskForPaid } from './autoCreate';

/**
 * payroll-icw section A — `ensureDocTaskForPaid(tx, entry)` unit. RUB-only
 * (payout_currency via assignments JOIN), idempotent ON CONFLICT against the
 * UNIQUE (month, curator_user_id, dev_id) triple (INV-4), dev_id from the
 * denormalized monthly_entries.dev_id (G-10). Never touches edo fields.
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

async function loadEntryRow(id: string) {
  const [row] = await db.select().from(monthlyEntries).where(eq(monthlyEntries.id, id));
  return row;
}

async function rubGraph(): Promise<GraphIds> {
  return seedGraph({
    curatorUserId: users.curator,
    payoutCurrency: 'RUB',
    rateCurrency: 'RUB',
  });
}

async function tasksFor(month: string, curatorUserId: string, devId: string) {
  return db
    .select()
    .from(docTasks)
    .where(
      and(
        eq(docTasks.month, month),
        eq(docTasks.curatorUserId, curatorUserId),
        eq(docTasks.devId, devId)
      )
    );
}

describe('ensureDocTaskForPaid', () => {
  test('A1: paid RUB → creates one doc_task (pending / not_ready)', async () => {
    const g = await rubGraph();
    const id = await seedEntry({
      curatorUserId: users.curator,
      graph: g,
      month: MONTH,
      status: 'paid',
    });
    const entry = await loadEntryRow(id);
    await ensureDocTaskForPaid(db, entry);

    const rows = await tasksFor(MONTH, users.curator, g.devId);
    expect(rows.length).toBe(1);
    expect(rows[0].status).toBe('pending');
    expect(rows[0].docReady).toBe('not_ready');
    expect(rows[0].month).toBe(MONTH);
    expect(rows[0].curatorUserId).toBe(users.curator);
    expect(rows[0].devId).toBe(g.devId);
  });

  test('A2: non-RUB paid → no doc_task (USD and EUR)', async () => {
    for (const cur of ['USD', 'EUR']) {
      await truncatePayments();
      const g = await seedGraph({
        curatorUserId: users.curator,
        payoutCurrency: cur,
        rateCurrency: cur,
      });
      const id = await seedEntry({
        curatorUserId: users.curator,
        graph: g,
        month: MONTH,
        status: 'paid',
      });
      const entry = await loadEntryRow(id);
      await ensureDocTaskForPaid(db, entry);
      const rows = await tasksFor(MONTH, users.curator, g.devId);
      expect(rows.length).toBe(0);
    }
  });

  test('A3: idempotent on re-pay (INV-4 UNIQUE triple)', async () => {
    const g = await rubGraph();
    const id = await seedEntry({
      curatorUserId: users.curator,
      graph: g,
      month: MONTH,
      status: 'paid',
    });
    const entry = await loadEntryRow(id);
    await ensureDocTaskForPaid(db, entry);
    await ensureDocTaskForPaid(db, entry); // second call must not throw or duplicate
    const rows = await tasksFor(MONTH, users.curator, g.devId);
    expect(rows.length).toBe(1);
  });

  test('A4: second assignment, same (curator,dev,month) → reuses the one task', async () => {
    const g = await rubGraph();
    // a second RUB assignment for the SAME dev/project, distinct assignment id
    const secondAssignmentId = crypto.randomUUID();
    await db.insert(assignments).values({
      id: secondAssignmentId,
      projectId: g.projectId,
      devId: g.devId,
      role: `Backend2-${secondAssignmentId.slice(0, 8)}`,
      rateType: 'monthly',
      rate: '100.0000',
      rateCurrency: 'RUB',
      payoutCurrency: 'RUB',
      contractorId: g.contractorId,
      performerId: g.performerId,
      updatedBy: users.curator,
    });
    const id1 = await seedEntry({
      curatorUserId: users.curator,
      graph: g,
      month: MONTH,
      status: 'paid',
    });
    const id2 = await seedEntry({
      curatorUserId: users.curator,
      graph: { ...g, assignmentId: secondAssignmentId },
      month: MONTH,
      status: 'paid',
    });
    await ensureDocTaskForPaid(db, await loadEntryRow(id1));
    await ensureDocTaskForPaid(db, await loadEntryRow(id2));
    const rows = await tasksFor(MONTH, users.curator, g.devId);
    expect(rows.length).toBe(1);
  });

  test('A5: payout_currency resolved via assignments JOIN, dev_id from entry', async () => {
    // RUB assignment → row is created; flipping the assignment to non-RUB proves
    // currency is read from the JOINed assignment, not a column on the entry.
    const g = await rubGraph();
    const id = await seedEntry({
      curatorUserId: users.curator,
      graph: g,
      month: MONTH,
      status: 'paid',
    });
    const entry = await loadEntryRow(id);
    await ensureDocTaskForPaid(db, entry);
    const rows = await tasksFor(MONTH, users.curator, g.devId);
    expect(rows.length).toBe(1);
    expect(rows[0].devId).toBe(entry.devId);

    // Flip the assignment currency → a fresh triple gets no row.
    await truncatePayments();
    const g2 = await seedGraph({
      curatorUserId: users.curator,
      payoutCurrency: 'USD',
      rateCurrency: 'USD',
    });
    const id2 = await seedEntry({
      curatorUserId: users.curator,
      graph: g2,
      month: MONTH,
      status: 'paid',
    });
    await ensureDocTaskForPaid(db, await loadEntryRow(id2));
    expect((await tasksFor(MONTH, users.curator, g2.devId)).length).toBe(0);
  });

  test('A6: does not pre-set edo fields', async () => {
    const g = await rubGraph();
    const id = await seedEntry({
      curatorUserId: users.curator,
      graph: g,
      month: MONTH,
      status: 'paid',
    });
    await ensureDocTaskForPaid(db, await loadEntryRow(id));
    const rows = await tasksFor(MONTH, users.curator, g.devId);
    expect(rows[0].edoSigned).toBe(false);
    expect(rows[0].edoSignedAt).toBeNull();
  });
});
