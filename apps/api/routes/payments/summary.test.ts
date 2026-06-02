import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { contractors, performers } from '@payrollinc/database/schema';
import { eq } from 'drizzle-orm';
import { db } from '../../db';
import {
  type GraphIds,
  seedEntry,
  seedGraph,
  seedRates,
  seedSplit,
  truncatePayments,
} from '../../services/payments/__fixtures__/payments-fixtures';
import { type SeededUser, seedUserWithSession } from '../../test-helpers/auth';

/**
 * payroll-2pp routes integration — FD payout summary: FD-all-scope (no curator
 * self-scope), composable filters, range rules, role-branch, and the per-entry
 * payout-text endpoint.
 */

const app = (await import('../../app')).default;
const MONTH = '2026-06';
const MONTH_DATE = '2026-06-01';

let curatorA: SeededUser;
let curatorB: SeededUser;
let fd: SeededUser;

beforeAll(async () => {
  curatorA = await seedUserWithSession('curator');
  curatorB = await seedUserWithSession('curator');
  fd = await seedUserWithSession('fd');
});
afterAll(async () => {
  await truncatePayments();
  await curatorA.cleanup();
  await curatorB.cleanup();
  await fd.cleanup();
});
beforeEach(async () => {
  await truncatePayments();
  // Rates with all three currencies active so payout is computable.
  await seedRates({
    month: MONTH_DATE,
    currencies: { RUB: { rate: '1' }, USD: { rate: '90' }, EUR: { rate: '100' } },
  });
});

function authed(path: string, cookie: string, init: RequestInit = {}) {
  return app.request(path, {
    ...init,
    headers: { 'content-type': 'application/json', cookie, ...(init.headers ?? {}) },
  });
}

type SummaryBody = {
  rows: Array<{
    devId: string;
    curatorUserId: string;
    paymentStatus: string;
    payer: string | null;
    performer: string | null;
  }>;
  groups: Array<{ devId: string; subtotalsByCurrency: Array<{ currency: string }> }>;
  summary: {
    statusSections: Array<{ status: string; count: number }>;
    currencySections: Array<{ currency: string; total: string }>;
  };
};

/** Seed an entry under a curator with explicit payout currency + status. */
async function seedScene(opts: {
  curator: SeededUser;
  payoutCurrency: string;
  status?: 'not_ready' | 'ready' | 'deferred' | 'payment_ready' | 'paid';
  month?: string;
}): Promise<GraphIds> {
  const g = await seedGraph({
    curatorUserId: opts.curator.id,
    payoutCurrency: opts.payoutCurrency,
    rateCurrency: opts.payoutCurrency,
  });
  await seedEntry({
    curatorUserId: opts.curator.id,
    graph: g,
    month: opts.month ?? MONTH_DATE,
    status: opts.status ?? 'ready',
    worked: '20',
  });
  return g;
}

// ---- D. FD scope + filters -------------------------------------------------

describe('GET /payments (FD summary) — scope + filters', () => {
  test('13. FD sees BOTH curators (no implicit self-scope)', async () => {
    await seedScene({ curator: curatorA, payoutCurrency: 'RUB' });
    await seedScene({ curator: curatorB, payoutCurrency: 'USD' });
    const res = await authed(`/api/v1/payments?month=${MONTH}`, fd.cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as SummaryBody;
    const curators = new Set(body.rows.map((r) => r.curatorUserId));
    expect(curators.has(curatorA.id)).toBe(true);
    expect(curators.has(curatorB.id)).toBe(true);
  });

  test('14. single filter developer_ids → only that dev; groups recompute', async () => {
    const gA = await seedScene({ curator: curatorA, payoutCurrency: 'RUB' });
    await seedScene({ curator: curatorB, payoutCurrency: 'USD' });
    const res = await authed(
      `/api/v1/payments?month=${MONTH}&developer_ids=${gA.devId}`,
      fd.cookie
    );
    const body = (await res.json()) as SummaryBody;
    expect(body.rows.every((r) => r.devId === gA.devId)).toBe(true);
    expect(body.groups.length).toBe(1);
  });

  test('15. composable AND: developer_ids & payment_statuses → intersection', async () => {
    const gA = await seedScene({ curator: curatorA, payoutCurrency: 'RUB', status: 'paid' });
    await seedScene({ curator: curatorA, payoutCurrency: 'RUB', status: 'ready' });
    const res = await authed(
      `/api/v1/payments?month=${MONTH}&developer_ids=${gA.devId}&payment_statuses=paid`,
      fd.cookie
    );
    const body = (await res.json()) as SummaryBody;
    expect(body.rows.length).toBe(1);
    expect(body.rows[0].paymentStatus).toBe('paid');
  });

  test('16. empty/absent filter is a no-op (all rows, not none)', async () => {
    await seedScene({ curator: curatorA, payoutCurrency: 'RUB' });
    await seedScene({ curator: curatorB, payoutCurrency: 'USD' });
    const res = await authed(`/api/v1/payments?month=${MONTH}`, fd.cookie);
    const body = (await res.json()) as SummaryBody;
    expect(body.rows.length).toBe(2);
  });

  test('17. curator_ids filters to the explicit curator (not implicit scope)', async () => {
    await seedScene({ curator: curatorA, payoutCurrency: 'RUB' });
    await seedScene({ curator: curatorB, payoutCurrency: 'USD' });
    const res = await authed(
      `/api/v1/payments?month=${MONTH}&curator_ids=${curatorB.id}`,
      fd.cookie
    );
    const body = (await res.json()) as SummaryBody;
    expect(body.rows.every((r) => r.curatorUserId === curatorB.id)).toBe(true);
  });

  test('18. response is one consistent {rows, groups, summary} snapshot (INV-31)', async () => {
    await seedScene({ curator: curatorA, payoutCurrency: 'RUB' });
    await seedScene({ curator: curatorB, payoutCurrency: 'USD' });
    const res = await authed(`/api/v1/payments?month=${MONTH}`, fd.cookie);
    const body = (await res.json()) as SummaryBody;
    // currency sections keep RUB and USD separate — never summed.
    const codes = body.summary.currencySections.map((s) => s.currency).sort();
    expect(codes).toEqual(['RUB', 'USD']);
    // 5 status buckets always present.
    expect(body.summary.statusSections.length).toBe(5);
  });

  test('M1: US-jurisdiction payer + US-only performer render non-blank names (not "—")', async () => {
    const g = await seedScene({ curator: curatorA, payoutCurrency: 'USD' });
    // Flip the seeded RU contractor → US (jurisdiction XOR: null the RU name).
    await db
      .update(contractors)
      .set({ jurisdiction: 'US', companyName: null, usCompanyName: 'US Payer LLC' })
      .where(eq(contractors.id, g.contractorId));
    // US-only performer: RU full_name null, US name present (us_full_name).
    await db
      .update(performers)
      .set({ fullName: null, usFullName: 'John Performer' })
      .where(eq(performers.id, g.performerId));

    const res = await authed(`/api/v1/payments?month=${MONTH}`, fd.cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as SummaryBody;
    const row = body.rows.find((r) => r.devId === g.devId)!;
    expect(row.payer).toBe('US Payer LLC');
    expect(row.performer).toBe('John Performer');
  });

  test('M1: US performer named only via org_name (us_full_name null) still resolves', async () => {
    const g = await seedScene({ curator: curatorA, payoutCurrency: 'USD' });
    await db
      .update(performers)
      .set({ fullName: null, usFullName: null, orgName: 'Acme Org' })
      .where(eq(performers.id, g.performerId));

    const res = await authed(`/api/v1/payments?month=${MONTH}`, fd.cookie);
    const body = (await res.json()) as SummaryBody;
    const row = body.rows.find((r) => r.devId === g.devId)!;
    expect(row.performer).toBe('Acme Org');
  });
});

// ---- E. Range --------------------------------------------------------------

describe('GET /payments (FD summary) — range', () => {
  test('19. range absent → only the single month', async () => {
    await seedScene({ curator: curatorA, payoutCurrency: 'RUB', month: MONTH_DATE });
    await seedScene({ curator: curatorA, payoutCurrency: 'RUB', month: '2026-08-01' });
    const res = await authed(`/api/v1/payments?month=${MONTH}`, fd.cookie);
    const body = (await res.json()) as SummaryBody;
    expect(body.rows.length).toBe(1);
  });

  test('20. range=true & end_month=2026-08 → rows across the range', async () => {
    await seedRates({ month: '2026-08-01', currencies: { RUB: { rate: '1' } } });
    await seedScene({ curator: curatorA, payoutCurrency: 'RUB', month: MONTH_DATE });
    await seedScene({ curator: curatorA, payoutCurrency: 'RUB', month: '2026-08-01' });
    const res = await authed(
      `/api/v1/payments?month=${MONTH}&range=true&end_month=2026-08`,
      fd.cookie
    );
    const body = (await res.json()) as SummaryBody;
    expect(body.rows.length).toBe(2);
  });

  test('21. range=true with end_month omitted → 422', async () => {
    const res = await authed(`/api/v1/payments?month=${MONTH}&range=true`, fd.cookie);
    expect(res.status).toBe(422);
  });
});

// ---- F. Role branch + RBAC -------------------------------------------------

describe('GET /payments — role branch', () => {
  test('23/24. curator gets the entries shape; FD gets the summary shape; anon → 401', async () => {
    await seedScene({ curator: curatorA, payoutCurrency: 'RUB' });
    const fdRes = await authed(`/api/v1/payments?month=${MONTH}`, fd.cookie);
    const fdBody = (await fdRes.json()) as Record<string, unknown>;
    expect(fdBody).toHaveProperty('rows');
    expect(fdBody).toHaveProperty('groups');
    expect(fdBody).toHaveProperty('summary');

    const curRes = await authed(`/api/v1/payments?month=${MONTH}`, curatorA.cookie);
    const curBody = (await curRes.json()) as Record<string, unknown>;
    expect(curBody).toHaveProperty('entries');
    expect(curBody).not.toHaveProperty('summary');

    expect((await app.request(`/api/v1/payments?month=${MONTH}`)).status).toBe(401);
  });
});

// ---- G. getPayoutText endpoint ---------------------------------------------

describe('GET /payments/:entryId/payout-text', () => {
  test('25. FD → { text } from the entry splits', async () => {
    const g = await seedGraph({ curatorUserId: curatorA.id, payoutCurrency: 'RUB' });
    const entryId = await seedEntry({
      curatorUserId: curatorA.id,
      graph: g,
      month: MONTH_DATE,
      status: 'ready',
    });
    await seedSplit({
      graph: g,
      month: MONTH_DATE,
      status: 'ready',
      currency: 'RUB',
      amount: '100000.0000',
    });
    const res = await authed(`/api/v1/payments/${entryId}/payout-text`, fd.cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { text: string };
    expect(body.text).toContain('Итого');
    expect(body.text).toContain('₽');
  });

  test('26. entry with no splits → a well-formed text, not a crash', async () => {
    const g = await seedGraph({ curatorUserId: curatorA.id, payoutCurrency: 'RUB' });
    const entryId = await seedEntry({
      curatorUserId: curatorA.id,
      graph: g,
      month: MONTH_DATE,
      status: 'ready',
    });
    const res = await authed(`/api/v1/payments/${entryId}/payout-text`, fd.cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { text: string };
    expect(body.text).toContain('Сплитов нет');
  });

  test('27. non-FD → 403', async () => {
    const g = await seedGraph({ curatorUserId: curatorA.id });
    const entryId = await seedEntry({
      curatorUserId: curatorA.id,
      graph: g,
      month: MONTH_DATE,
      status: 'ready',
    });
    expect((await authed(`/api/v1/payments/${entryId}/payout-text`, curatorA.cookie)).status).toBe(
      403
    );
  });
});
