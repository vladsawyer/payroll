import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { monthlyEntries } from '@payrollinc/database/schema';
import { eq } from 'drizzle-orm';
import { db } from '../../db';
import { ConflictError, ValidationError } from '../../lib/errors';
import {
  type SeededUsers,
  seedEntry,
  seedGraph,
  seedRates,
  seedSplit,
  seedUsers,
  truncatePayments,
} from './__fixtures__/payments-fixtures';
import {
  createEntry,
  ensureMonthSeeded,
  entryEditLocked,
  listEntries,
  updateEntry,
} from './entries';

/**
 * payroll-8uk TDD — monthly_entries CRUD: edit-lock (G-e/INV-24), create
 * (dev_id denormalize G-10 + curator routing INV-50 + UNIQUE 422 INV-2),
 * copy-prior-month (FR-CUR-03), optimistic-version edit, list projection (G-01).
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

// ---- B. entryEditLocked predicate (G-e) -----------------------------------

describe('entryEditLocked (G-e / INV-24)', () => {
  test('B5: editable (false) when not_ready/ready/deferred AND zero splits', async () => {
    for (const status of ['not_ready', 'ready', 'deferred'] as const) {
      const g = await seedGraph({ curatorUserId: users.curator });
      const id = await seedEntry({ curatorUserId: users.curator, graph: g, month: MONTH, status });
      const entry = await loadEntry(id);
      expect(await entryEditLocked(db, entry)).toBe(false);
    }
  });

  test('B6: locked (true) when status ∈ (payment_ready, paid), regardless of splits', async () => {
    for (const status of ['payment_ready', 'paid'] as const) {
      const g = await seedGraph({ curatorUserId: users.curator });
      const id = await seedEntry({ curatorUserId: users.curator, graph: g, month: MONTH, status });
      const entry = await loadEntry(id);
      expect(await entryEditLocked(db, entry)).toBe(true);
    }
  });

  test('B7: locked (true) when ANY split exists for (month,dev_id) — even not_ready', async () => {
    const g = await seedGraph({ curatorUserId: users.curator });
    const id = await seedEntry({ curatorUserId: users.curator, graph: g, month: MONTH });
    await seedSplit({ graph: g, month: MONTH, status: 'not_ready' });
    const entry = await loadEntry(id);
    expect(await entryEditLocked(db, entry)).toBe(true);
  });

  test('B8: lock keys on (month,dev_id) — different month/dev does NOT lock', async () => {
    const g = await seedGraph({ curatorUserId: users.curator });
    const id = await seedEntry({ curatorUserId: users.curator, graph: g, month: MONTH });
    // split for the SAME dev but a DIFFERENT month → no lock
    await seedSplit({ graph: g, month: '2026-07-01', status: 'paid' });
    expect(await entryEditLocked(db, await loadEntry(id))).toBe(false);
    // split for a DIFFERENT dev in the SAME month → no lock
    const g2 = await seedGraph({ curatorUserId: users.curator });
    await seedSplit({ graph: g2, month: MONTH, status: 'paid', devId: g2.devId });
    expect(await entryEditLocked(db, await loadEntry(id))).toBe(false);
  });
});

// ---- C. createEntry — UNIQUE + denormalize + routing ----------------------

describe('createEntry', () => {
  test('C9: persists denormalized dev_id from the assignment (G-10)', async () => {
    const g = await seedGraph({ curatorUserId: users.curator });
    const row = await createEntry(db, {
      assignmentId: g.assignmentId,
      month: MONTH,
      userId: users.curator,
    });
    expect(row.devId).toBe(g.devId);
  });

  test('C10: curator_user_id routed from team-member, not caller (INV-50)', async () => {
    // team-member curator = curator (X); caller = curator2 (different)
    const g = await seedGraph({ curatorUserId: users.curator });
    const row = await createEntry(db, {
      assignmentId: g.assignmentId,
      month: MONTH,
      userId: users.curator2,
    });
    expect(row.curatorUserId).toBe(users.curator);
  });

  test('C11: duplicate triple → ValidationError 422 (INV-2)', async () => {
    const g = await seedGraph({ curatorUserId: users.curator });
    await createEntry(db, { assignmentId: g.assignmentId, month: MONTH, userId: users.curator });
    let err: unknown;
    try {
      await createEntry(db, { assignmentId: g.assignmentId, month: MONTH, userId: users.curator });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ValidationError);
    expect((err as ValidationError).status).toBe(422);
  });

  test('C12: defaults not_ready, worked=0, adjustment=0, version=1', async () => {
    const g = await seedGraph({ curatorUserId: users.curator });
    const row = await createEntry(db, {
      assignmentId: g.assignmentId,
      month: MONTH,
      userId: users.curator,
    });
    expect(row.paymentStatus).toBe('not_ready');
    expect(Number(row.worked)).toBe(0);
    expect(Number(row.adjustment)).toBe(0);
    expect(row.version).toBe(1);
  });
});

// ---- D. ensureMonthSeeded — copy-prior-month (FR-CUR-03) ------------------

describe('ensureMonthSeeded', () => {
  test('D13: first open copies prior-month entries (values reset)', async () => {
    const g1 = await seedGraph({ curatorUserId: users.curator });
    const g2 = await seedGraph({ curatorUserId: users.curator });
    // prior month 2026-05 has 2 entries with non-zero worked + advanced status
    await seedEntry({
      curatorUserId: users.curator,
      graph: g1,
      month: '2026-05-01',
      status: 'paid',
      worked: '15',
    });
    await seedEntry({
      curatorUserId: users.curator,
      graph: g2,
      month: '2026-05-01',
      status: 'ready',
      worked: '10',
    });
    await ensureMonthSeeded(db, {
      curatorUserId: users.curator,
      month: '2026-06-01',
      userId: users.curator,
    });
    const rows = await db
      .select()
      .from(monthlyEntries)
      .where(eq(monthlyEntries.month, '2026-06-01'));
    expect(rows.length).toBe(2);
    for (const r of rows) {
      expect(r.paymentStatus).toBe('not_ready');
      expect(Number(r.worked)).toBe(0);
      expect(Number(r.adjustment)).toBe(0);
      expect(r.version).toBe(1);
    }
    const assignmentIds = rows.map((r) => r.assignmentId).sort();
    expect(assignmentIds).toEqual([g1.assignmentId, g2.assignmentId].sort());
  });

  test('D14: no prior month → seed from active assignments (curator-routed INV-50)', async () => {
    const gMine = await seedGraph({ curatorUserId: users.curator });
    const gOther = await seedGraph({ curatorUserId: users.curator2 });
    await ensureMonthSeeded(db, {
      curatorUserId: users.curator,
      month: MONTH,
      userId: users.curator,
    });
    const rows = await db.select().from(monthlyEntries).where(eq(monthlyEntries.month, MONTH));
    expect(rows.length).toBe(1);
    expect(rows[0].assignmentId).toBe(gMine.assignmentId);
    expect(rows[0].curatorUserId).toBe(users.curator);
    void gOther;
  });

  test('D15: idempotent — second call no-ops', async () => {
    await seedGraph({ curatorUserId: users.curator });
    await ensureMonthSeeded(db, {
      curatorUserId: users.curator,
      month: MONTH,
      userId: users.curator,
    });
    await ensureMonthSeeded(db, {
      curatorUserId: users.curator,
      month: MONTH,
      userId: users.curator,
    });
    const rows = await db.select().from(monthlyEntries).where(eq(monthlyEntries.month, MONTH));
    expect(rows.length).toBe(1);
  });
});

// ---- E. updateEntry — edit-lock gate + optimistic version -----------------

describe('updateEntry', () => {
  test('E17: blocked when locked → 422 before touching the row', async () => {
    const g = await seedGraph({ curatorUserId: users.curator });
    const id = await seedEntry({
      curatorUserId: users.curator,
      graph: g,
      month: MONTH,
      status: 'payment_ready',
      worked: '5',
    });
    let err: unknown;
    try {
      await updateEntry(db, {
        id,
        expectedVersion: 1,
        patch: { worked: '99' },
        userId: users.curator,
      });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ValidationError);
    const after = await loadEntry(id);
    expect(Number(after.worked)).toBe(5);
    expect(after.version).toBe(1);
  });

  test('E18: succeeds when unlocked, bumps version + stamps audit', async () => {
    const g = await seedGraph({ curatorUserId: users.curator });
    const id = await seedEntry({ curatorUserId: users.curator, graph: g, month: MONTH });
    const row = await updateEntry(db, {
      id,
      expectedVersion: 1,
      patch: { worked: '12.50' },
      userId: users.curator,
    });
    expect(Number(row.worked)).toBe(12.5);
    expect(row.version).toBe(2);
    expect(row.updatedBy).toBe(users.curator);
  });

  test('E19: stale version → 409', async () => {
    const g = await seedGraph({ curatorUserId: users.curator });
    const id = await seedEntry({ curatorUserId: users.curator, graph: g, month: MONTH });
    let err: unknown;
    try {
      await updateEntry(db, {
        id,
        expectedVersion: 99,
        patch: { worked: '1' },
        userId: users.curator,
      });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ConflictError);
    expect((err as ConflictError).status).toBe(409);
  });

  test('E20: comment-only patch; comment:null clears', async () => {
    const g = await seedGraph({ curatorUserId: users.curator });
    const id = await seedEntry({ curatorUserId: users.curator, graph: g, month: MONTH });
    const r1 = await updateEntry(db, {
      id,
      expectedVersion: 1,
      patch: { comment: 'hi' },
      userId: users.curator,
    });
    expect(r1.comment).toBe('hi');
    const r2 = await updateEntry(db, {
      id,
      expectedVersion: 2,
      patch: { comment: null },
      userId: users.curator,
    });
    expect(r2.comment).toBeNull();
  });
});

// ---- F. listEntries — projection + per-row hints --------------------------

describe('listEntries', () => {
  async function seedReadyRates() {
    await seedRates({
      month: MONTH,
      workDays: 20,
      currencies: { USD: { rate: '90', nominal: 1 } },
    });
  }

  test('F21: curator sees only own entries (G-01)', async () => {
    const gMine = await seedGraph({ curatorUserId: users.curator });
    const gOther = await seedGraph({ curatorUserId: users.curator2 });
    await seedEntry({ curatorUserId: users.curator, graph: gMine, month: MONTH });
    await seedEntry({ curatorUserId: users.curator2, graph: gOther, month: MONTH });
    const rows = await listEntries(db, { curatorUserId: users.curator, month: MONTH });
    expect(rows.length).toBe(1);
    expect(rows[0].curatorUserId).toBe(users.curator);
  });

  test('F22: projects the display columns; rate anchored at YYYY-MM-01 (INV-27)', async () => {
    await seedReadyRates();
    const g = await seedGraph({
      curatorUserId: users.curator,
      rateType: 'monthly',
      rate: '1000',
      rateCurrency: 'USD',
      payoutCurrency: 'USD',
    });
    await seedEntry({ curatorUserId: users.curator, graph: g, month: MONTH, worked: '10' });
    const [row] = await listEntries(db, { curatorUserId: users.curator, month: MONTH });
    expect(row.developer).toBe('Dev');
    expect(row.project).toBe('Proj');
    expect(row.clientRole).toBe('Backend');
    expect(row.rateType).toBe('monthly');
    expect(row.rate).toBe('1000.0000'); // effective assignment rate (anchor 01)
    expect(Number(row.worked)).toBe(10);
    expect(row.contractor).toBe('Payer');
    expect(row.performer).toBe('Performer');
    // monthly gross = (1000/20)*10 = 500 USD → USD identity → 500
    expect(Number(row.payout)).toBe(500);
  });

  test('F23: row DTO carries payment_status / deferred_to_month / version / entry_edit_locked', async () => {
    const g = await seedGraph({ curatorUserId: users.curator });
    const id = await seedEntry({
      curatorUserId: users.curator,
      graph: g,
      month: MONTH,
      status: 'deferred',
      deferredToMonth: '2026-07-01',
    });
    await seedSplit({ graph: g, month: MONTH, status: 'not_ready' }); // flips edit-lock
    const [row] = await listEntries(db, { curatorUserId: users.curator, month: MONTH });
    expect(row.id).toBe(id);
    expect(row.paymentStatus).toBe('deferred');
    expect(row.deferredToMonth).toBe('2026-07-01');
    expect(row.version).toBe(1);
    expect(row.entryEditLocked).toBe(true); // any split exists
  });

  test('F24: endMonth range returns rows BETWEEN month AND endMonth inclusive', async () => {
    const g = await seedGraph({ curatorUserId: users.curator });
    await seedEntry({ curatorUserId: users.curator, graph: g, month: '2026-06-01' });
    const g2 = await seedGraph({ curatorUserId: users.curator });
    await seedEntry({ curatorUserId: users.curator, graph: g2, month: '2026-07-01' });
    const g3 = await seedGraph({ curatorUserId: users.curator });
    await seedEntry({ curatorUserId: users.curator, graph: g3, month: '2026-09-01' });
    const rows = await listEntries(db, {
      curatorUserId: users.curator,
      month: '2026-06-01',
      endMonth: '2026-07-01',
    });
    expect(rows.length).toBe(2);
  });

  test('F25: inline breakdown DTO present; graceful when currencies inactive', async () => {
    // No rates seeded for the month → payout 0, breakdown surfaces gracefully.
    const g = await seedGraph({
      curatorUserId: users.curator,
      rateType: 'monthly',
      rateCurrency: 'EUR',
      payoutCurrency: 'EUR',
    });
    await seedEntry({ curatorUserId: users.curator, graph: g, month: MONTH, worked: '5' });
    const [row] = await listEntries(db, { curatorUserId: users.curator, month: MONTH });
    expect(row.breakdown).toBeDefined();
    expect(row.breakdown.currenciesReady).toBe(false);
    expect(Number(row.payout)).toBe(0);
  });
});
