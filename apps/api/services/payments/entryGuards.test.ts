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
  seedSplit,
  seedUsers,
  truncatePayments,
} from './__fixtures__/payments-fixtures';
import { entryEditLocked } from './entries';
import { getEntryGuards } from './guards';

/**
 * payroll-2l5 TDD — getEntryGuards is a THIN aggregator over the existing
 * predicates. The central goal is CONSISTENCY: each field === the source helper.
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
async function readyRates() {
  await seedRates({ month: MONTH, workDays: 20, currencies: { USD: { rate: '90' } } });
}

// ---- B. field correctness -------------------------------------------------

describe('getEntryGuards field correctness', () => {
  test('B3: entry_edit_locked === entryEditLocked (G-e), matrix of cases', async () => {
    // not_ready, zero splits → false
    const g1 = await seedGraph({ curatorUserId: users.curator });
    const id1 = await seedEntry({ curatorUserId: users.curator, graph: g1, month: MONTH });
    const e1 = await loadEntry(id1);
    expect((await getEntryGuards(db, e1, 'curator')).entry_edit_locked).toBe(
      await entryEditLocked(db, e1)
    );

    // paid → true
    const g2 = await seedGraph({ curatorUserId: users.curator });
    const id2 = await seedEntry({
      curatorUserId: users.curator,
      graph: g2,
      month: MONTH,
      status: 'paid',
    });
    const e2 = await loadEntry(id2);
    expect((await getEntryGuards(db, e2, 'fd')).entry_edit_locked).toBe(
      await entryEditLocked(db, e2)
    );
    expect((await getEntryGuards(db, e2, 'fd')).entry_edit_locked).toBe(true);
  });

  test('B4: is_rates_ready mirrors isRatesReady (G-a)', async () => {
    await readyRates();
    const g = await seedGraph({
      curatorUserId: users.curator,
      rateCurrency: 'USD',
      payoutCurrency: 'USD',
    });
    const id = await seedEntry({ curatorUserId: users.curator, graph: g, month: MONTH });
    const guards = await getEntryGuards(db, await loadEntry(id), 'curator');
    expect(guards.is_rates_ready.ready).toBe(true);
    expect(guards.is_rates_ready.missing).toEqual([]);
  });

  test('B5: blocked_reason mirrors getBlockedReason (G-b)', async () => {
    const g = await seedGraph({ curatorUserId: users.curator, withContractor: false });
    const id = await seedEntry({ curatorUserId: users.curator, graph: g, month: MONTH });
    const guards = await getEntryGuards(db, await loadEntry(id), 'fd');
    expect(guards.blocked_reason).toBe('Не выбран плательщик');
  });

  test('B6: locked_for_reset === hasReadyOrPaidSplit (G-d)', async () => {
    const g = await seedGraph({ curatorUserId: users.curator });
    const id = await seedEntry({ curatorUserId: users.curator, graph: g, month: MONTH });
    // not_ready split → false
    await seedSplit({ graph: g, month: MONTH, status: 'not_ready' });
    expect((await getEntryGuards(db, await loadEntry(id), 'fd')).locked_for_reset).toBe(false);
    // payment_ready split → true
    await seedSplit({ graph: g, month: MONTH, status: 'payment_ready' });
    expect((await getEntryGuards(db, await loadEntry(id), 'fd')).locked_for_reset).toBe(true);
  });

  test('B7: entry_edit_locked vs locked_for_reset differ on a not_ready split', async () => {
    const g = await seedGraph({ curatorUserId: users.curator });
    const id = await seedEntry({ curatorUserId: users.curator, graph: g, month: MONTH });
    await seedSplit({ graph: g, month: MONTH, status: 'not_ready' });
    const guards = await getEntryGuards(db, await loadEntry(id), 'fd');
    expect(guards.entry_edit_locked).toBe(true); // anySplitExists
    expect(guards.locked_for_reset).toBe(false); // no ready/paid split
  });
});

// ---- C. allowed_transitions -----------------------------------------------

describe('allowed_transitions', () => {
  test('C8: filters by (from, role) — curator ready lists E2, E4 only', async () => {
    const g = await seedGraph({ curatorUserId: users.curator });
    const id = await seedEntry({
      curatorUserId: users.curator,
      graph: g,
      month: MONTH,
      status: 'ready',
    });
    const curator = await getEntryGuards(db, await loadEntry(id), 'curator');
    const cTo = curator.allowed_transitions.map((t) => t.to).sort();
    expect(cTo).toEqual(['not_ready', 'deferred'].sort());

    const fd = await getEntryGuards(db, await loadEntry(id), 'fd');
    const fTo = fd.allowed_transitions.map((t) => t.to).sort();
    expect(fTo).toEqual(['payment_ready', 'deferred'].sort());
  });

  test('C9: ready option disabled when !is_rates_ready', async () => {
    const g = await seedGraph({ curatorUserId: users.curator }); // no rates
    const id = await seedEntry({ curatorUserId: users.curator, graph: g, month: MONTH });
    const blocked = await getEntryGuards(db, await loadEntry(id), 'curator');
    const readyOpt = blocked.allowed_transitions.find((t) => t.to === 'ready');
    expect(readyOpt?.disabled).toBe(true);
    expect(readyOpt?.disabledHint).toBeTruthy();

    await readyRates();
    const g2 = await seedGraph({
      curatorUserId: users.curator,
      rateCurrency: 'USD',
      payoutCurrency: 'USD',
    });
    const id2 = await seedEntry({ curatorUserId: users.curator, graph: g2, month: MONTH });
    const ok = await getEntryGuards(db, await loadEntry(id2), 'curator');
    expect(ok.allowed_transitions.find((t) => t.to === 'ready')?.disabled).toBe(false);
  });

  test('C10: payment_ready disabled when blocked_reason≠null', async () => {
    const blocked = await seedGraph({ curatorUserId: users.curator, withContractor: false });
    const id = await seedEntry({
      curatorUserId: users.curator,
      graph: blocked,
      month: MONTH,
      status: 'ready',
    });
    const fd = await getEntryGuards(db, await loadEntry(id), 'fd');
    const pr = fd.allowed_transitions.find((t) => t.to === 'payment_ready');
    expect(pr?.disabled).toBe(true);
    expect(pr?.disabledHint).toBe('Не выбран плательщик');
  });

  test('C11: defer transition disabled when locked_for_reset', async () => {
    const g = await seedGraph({ curatorUserId: users.curator });
    const id = await seedEntry({
      curatorUserId: users.curator,
      graph: g,
      month: MONTH,
      status: 'ready',
    });
    await seedSplit({ graph: g, month: MONTH, status: 'payment_ready' });
    const guards = await getEntryGuards(db, await loadEntry(id), 'curator');
    const deferOpt = guards.allowed_transitions.find((t) => t.to === 'deferred');
    expect(deferOpt?.disabled).toBe(true);
  });

  test('C12: a paid entry as curator yields no curator transitions', async () => {
    const g = await seedGraph({ curatorUserId: users.curator });
    const id = await seedEntry({
      curatorUserId: users.curator,
      graph: g,
      month: MONTH,
      status: 'paid',
    });
    const guards = await getEntryGuards(db, await loadEntry(id), 'curator');
    expect(guards.allowed_transitions.length).toBe(0);
  });

  test('B-edo: blocked_reason EDO branch + satisfied', async () => {
    const g = await seedGraph({ curatorUserId: users.curator, edoEnabled: true });
    const id = await seedEntry({ curatorUserId: users.curator, graph: g, month: MONTH });
    await seedDocTask({
      curatorUserId: users.curator,
      devId: g.devId,
      month: MONTH,
      edoSigned: false,
    });
    expect((await getEntryGuards(db, await loadEntry(id), 'fd')).blocked_reason).toBe(
      'ЭДО не подписано'
    );
  });
});
