import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { contractors, paymentSplits, performers } from '@payrollinc/database/schema';
import type { OrgFormRuPerformer, OrgFormUsPerformer } from '@payrollinc/shared';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import {
  type GraphIds,
  seedContract,
  seedEntry,
  seedGraph,
  seedRates,
  seedSplit,
  truncatePayments,
} from '../../services/payments/__fixtures__/payments-fixtures';
import { type SeededUser, seedUserWithSession } from '../../test-helpers/auth';

/**
 * payroll-1uy routes integration — FD-only split CRUD + the S0-S6 matrix + the
 * G-c save guard (INV-9/10/11/12/20) + the G-d/INV-18 reset lock. Drives the
 * Hono app in-process with a real Better-Auth session cookie.
 */

const app = (await import('../../app')).default;
const MONTH = '2026-06';
const MONTH_DATE = '2026-06-01';

let curator: SeededUser;
let fd: SeededUser;

beforeAll(async () => {
  curator = await seedUserWithSession('curator');
  fd = await seedUserWithSession('fd');
});
afterAll(async () => {
  await truncatePayments();
  await curator.cleanup();
  await fd.cleanup();
});
beforeEach(async () => {
  await truncatePayments();
});

function authed(path: string, cookie: string, init: RequestInit = {}) {
  return app.request(path, {
    ...init,
    headers: { 'content-type': 'application/json', cookie, ...(init.headers ?? {}) },
  });
}

/** Seed an RU-jurisdiction graph + a savable (ready) entry + active RUB/USD/EUR. */
async function savableGraph(opts?: {
  jurisdiction?: 'RU' | 'US';
  orgForm?: OrgFormRuPerformer | null;
  usOrgForm?: OrgFormUsPerformer | null;
  withContract?: boolean;
  contractExists?: boolean;
  status?: 'not_ready' | 'ready' | 'deferred' | 'payment_ready' | 'paid';
}): Promise<{ g: GraphIds; entryId: string }> {
  const {
    jurisdiction = 'RU',
    orgForm = 'ИП',
    usOrgForm = null,
    withContract = true,
    contractExists = true,
    status = 'ready',
  } = opts ?? {};
  const g = await seedGraph({ curatorUserId: curator.id });
  // Set the contractor jurisdiction + performer block markers.
  await db
    .update(contractors)
    .set(
      jurisdiction === 'RU'
        ? { jurisdiction: 'RU', companyName: 'RU Payer', usCompanyName: null }
        : { jurisdiction: 'US', usCompanyName: 'US Payer', companyName: null }
    )
    .where(eq(contractors.id, g.contractorId));
  await db.update(performers).set({ orgForm, usOrgForm }).where(eq(performers.id, g.performerId));
  await seedRates({
    month: MONTH_DATE,
    currencies: { RUB: { rate: '1' }, USD: { rate: '90' }, EUR: { rate: '100' } },
  });
  if (withContract) {
    await seedContract({ graph: g, jurisdiction, contractExists });
  }
  const entryId = await seedEntry({
    curatorUserId: curator.id,
    graph: g,
    month: MONTH_DATE,
    status,
  });
  return { g, entryId };
}

function postSplit(g: GraphIds, body: Record<string, unknown>, cookie = fd.cookie) {
  return authed(`/api/v1/payments/${g.devId}/splits?month=${MONTH}`, cookie, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

function validBody(g: GraphIds, over: Record<string, unknown> = {}) {
  return {
    contractorId: g.contractorId,
    performerId: g.performerId,
    amount: '1000.0000',
    currency: 'RUB',
    payDate: null,
    ...over,
  };
}

// ---- D. createSplit (S0 / G-c) --------------------------------------------

describe('POST /payments/:devId/splits — S0 / G-c', () => {
  test('15. happy path → 201; status=not_ready, version=1, routing NOT NULL, audit stamped', async () => {
    const { g } = await savableGraph();
    const res = await postSplit(g, validBody(g));
    expect(res.status).toBe(201);
    const row = (await res.json()) as {
      status: string;
      version: number;
      contractorId: string;
      performerId: string;
      updatedBy: string;
    };
    expect(row.status).toBe('not_ready');
    expect(row.version).toBe(1);
    expect(row.contractorId).toBe(g.contractorId);
    expect(row.performerId).toBe(g.performerId);
    expect(row.updatedBy).toBe(fd.id);
  });

  test('16. no entry for (month,dev) → 422 «Нет выплаты для этого месяца»', async () => {
    const g = await seedGraph({ curatorUserId: curator.id });
    await db.update(performers).set({ orgForm: 'ИП' }).where(eq(performers.id, g.performerId));
    await seedRates({ month: MONTH_DATE, currencies: { RUB: { rate: '1' } } });
    await seedContract({ graph: g, jurisdiction: 'RU', contractExists: true });
    const res = await postSplit(g, validBody(g));
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toBe('Нет выплаты для этого месяца');
  });

  test('17a. entry not savable (not_ready) → 422 «Выплата не готова к разнесению»', async () => {
    const { g } = await savableGraph({ status: 'not_ready' });
    const res = await postSplit(g, validBody(g));
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toBe('Выплата не готова к разнесению');
  });

  test('17b. INV-9 RU-only + RU + non-RUB → 422 «RU-исполнителю можно только RUB»', async () => {
    const { g } = await savableGraph(); // RU/ruOnly
    const res = await postSplit(g, validBody(g, { currency: 'USD' }));
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toBe('RU-исполнителю можно только RUB');
  });

  test('17c. INV-10 US-only + US + RUB → 422 «US-исполнителю нельзя RUB»', async () => {
    const { g } = await savableGraph({ jurisdiction: 'US', orgForm: null, usOrgForm: 'LLC' });
    const res = await postSplit(g, validBody(g, { currency: 'RUB' }));
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toBe('US-исполнителю нельзя RUB');
  });

  test('17d. missing contract (INV-12) → 422 «Нет действующего договора для этой пары»', async () => {
    const { g } = await savableGraph({ withContract: false });
    const res = await postSplit(g, validBody(g));
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Нет действующего договора для этой пары'
    );
  });

  test('17e. contract row exists but contract_exists=false → same 422 (INV-12)', async () => {
    const { g } = await savableGraph({ contractExists: false });
    const res = await postSplit(g, validBody(g));
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Нет действующего договора для этой пары'
    );
  });

  test('19. RBAC: curator → 403; unauthenticated → 401', async () => {
    const { g } = await savableGraph();
    expect((await postSplit(g, validBody(g), curator.cookie)).status).toBe(403);
    const anon = await app.request(`/api/v1/payments/${g.devId}/splits?month=${MONTH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(validBody(g)),
    });
    expect(anon.status).toBe(401);
  });

  test('S7/INV-17: status:"deferred" in PATCH never reaches the service (422 at Zod)', async () => {
    const { g } = await savableGraph();
    const created = await postSplit(g, validBody(g));
    const split = (await created.json()) as { id: string; version: number };
    const res = await authed(`/api/v1/payments/${g.devId}/splits/${split.id}`, fd.cookie, {
      method: 'PATCH',
      body: JSON.stringify({
        status: 'deferred',
        expectedFrom: 'not_ready',
        version: split.version,
      }),
    });
    expect(res.status).toBe(422);
  });
});

// ---- E. transitions S1-S6 -------------------------------------------------

describe('PATCH /payments/:devId/splits/:id — S1-S6 transitions', () => {
  async function aSplit(): Promise<{ id: string; version: number; devId: string }> {
    const { g } = await savableGraph();
    const res = await postSplit(g, validBody(g));
    return (await res.json()) as { id: string; version: number; devId: string };
  }

  test('20. legal not_ready→ready → 200, version 2', async () => {
    const split = await aSplit();
    const res = await authed(`/api/v1/payments/${split.devId}/splits/${split.id}`, fd.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'ready', expectedFrom: 'not_ready', version: split.version }),
    });
    expect(res.status).toBe(200);
    const row = (await res.json()) as { status: string; version: number };
    expect(row.status).toBe('ready');
    expect(row.version).toBe(2);
  });

  test('21. rollback payment_ready→ready allowed', async () => {
    const split = await aSplit();
    const url = `/api/v1/payments/${split.devId}/splits/${split.id}`;
    // advance to payment_ready
    await authed(url, fd.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'ready', expectedFrom: 'not_ready', version: 1 }),
    });
    await authed(url, fd.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'payment_ready', expectedFrom: 'ready', version: 2 }),
    });
    const res = await authed(url, fd.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'ready', expectedFrom: 'payment_ready', version: 3 }),
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { status: string }).status).toBe('ready');
  });

  test('22. illegal not_ready→paid → 422 «invalid transition»', async () => {
    const split = await aSplit();
    const res = await authed(`/api/v1/payments/${split.devId}/splits/${split.id}`, fd.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'paid', expectedFrom: 'not_ready', version: split.version }),
    });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toBe('invalid transition');
  });

  test('23. stale version → 409 with current_state', async () => {
    const split = await aSplit();
    const res = await authed(`/api/v1/payments/${split.devId}/splits/${split.id}`, fd.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'ready', expectedFrom: 'not_ready', version: 999 }),
    });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { current_state: unknown }).current_state).toBeDefined();
  });
});

// ---- F. updateSplitFields -------------------------------------------------

describe('PATCH /payments/:devId/splits/:id — field edits', () => {
  test('25. amount edit with matching version → 200, version+1', async () => {
    const { g } = await savableGraph();
    const created = await postSplit(g, validBody(g));
    const split = (await created.json()) as { id: string; version: number };
    const res = await authed(`/api/v1/payments/${g.devId}/splits/${split.id}`, fd.cookie, {
      method: 'PATCH',
      headers: { 'If-Match': String(split.version) },
      body: JSON.stringify({ amount: '2000.0000' }),
    });
    expect(res.status).toBe(200);
    const row = (await res.json()) as { amount: string; version: number };
    expect(row.amount).toBe('2000.0000');
    expect(row.version).toBe(2);
  });

  test('26. illegal currency change re-runs validation → 422; DB unchanged', async () => {
    const { g } = await savableGraph(); // RU/ruOnly
    const created = await postSplit(g, validBody(g));
    const split = (await created.json()) as { id: string; version: number };
    const res = await authed(`/api/v1/payments/${g.devId}/splits/${split.id}`, fd.cookie, {
      method: 'PATCH',
      headers: { 'If-Match': String(split.version) },
      body: JSON.stringify({ currency: 'USD' }),
    });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toBe('RU-исполнителю можно только RUB');
    const [row] = await db.select().from(paymentSplits).where(eq(paymentSplits.id, split.id));
    expect(row.currency).toBe('RUB');
  });
});

// ---- G. deleteSplits / reset lock (G-d / INV-18) --------------------------

describe('DELETE /payments/:devId/splits — reset lock', () => {
  test('28. blocked when any split is payment_ready/paid → 422; nothing deleted', async () => {
    const { g } = await savableGraph();
    await seedSplit({ graph: g, month: MONTH_DATE, status: 'not_ready', currency: 'RUB' });
    await seedSplit({ graph: g, month: MONTH_DATE, status: 'paid', currency: 'RUB' });
    const res = await authed(`/api/v1/payments/${g.devId}/splits?month=${MONTH}`, fd.cookie, {
      method: 'DELETE',
    });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Нельзя сбросить: есть готовые/оплаченные сплиты'
    );
    const rows = await db
      .select()
      .from(paymentSplits)
      .where(and(eq(paymentSplits.month, MONTH_DATE), eq(paymentSplits.devId, g.devId)));
    expect(rows.length).toBe(2);
  });

  test('29. allowed when all not_ready/ready → 200 {deleted}; only this (month,dev) cleared', async () => {
    const { g } = await savableGraph();
    await seedSplit({ graph: g, month: MONTH_DATE, status: 'not_ready', currency: 'RUB' });
    await seedSplit({ graph: g, month: MONTH_DATE, status: 'ready', currency: 'RUB' });
    // a split for a DIFFERENT month must remain.
    await seedSplit({ graph: g, month: '2026-07-01', status: 'not_ready', currency: 'RUB' });
    const res = await authed(`/api/v1/payments/${g.devId}/splits?month=${MONTH}`, fd.cookie, {
      method: 'DELETE',
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { deleted: number }).deleted).toBe(2);
    const remaining = await db.select().from(paymentSplits).where(eq(paymentSplits.devId, g.devId));
    expect(remaining.length).toBe(1);
    expect(remaining[0].month).toBe('2026-07-01');
  });
});

// ---- H. listSplits --------------------------------------------------------

describe('GET /payments/:devId/splits', () => {
  test('31. FD → all splits for (month,dev) joined to display names', async () => {
    const { g } = await savableGraph();
    await seedSplit({ graph: g, month: MONTH_DATE, status: 'not_ready', currency: 'RUB' });
    await seedSplit({ graph: g, month: MONTH_DATE, status: 'ready', currency: 'RUB' });
    const res = await authed(`/api/v1/payments/${g.devId}/splits?month=${MONTH}`, fd.cookie);
    expect(res.status).toBe(200);
    const rows = (await res.json()) as Array<{
      contractor: string | null;
      performer: string | null;
    }>;
    expect(rows.length).toBe(2);
    expect(rows[0].performer).toBe('Performer');
  });

  test('M1: US-jurisdiction contractor + US-only performer render non-blank names (not "—")', async () => {
    // savableGraph(US) sets contractor.usCompanyName='US Payer' + nulls company_name.
    const { g } = await savableGraph({ jurisdiction: 'US', orgForm: null, usOrgForm: 'LLC' });
    // US-only performer: RU full_name null, US name present (us_full_name).
    await db
      .update(performers)
      .set({ fullName: null, usFullName: 'John Performer' })
      .where(eq(performers.id, g.performerId));
    await seedSplit({ graph: g, month: MONTH_DATE, status: 'not_ready', currency: 'USD' });

    const res = await authed(`/api/v1/payments/${g.devId}/splits?month=${MONTH}`, fd.cookie);
    expect(res.status).toBe(200);
    const rows = (await res.json()) as Array<{
      contractor: string | null;
      performer: string | null;
    }>;
    expect(rows.length).toBe(1);
    expect(rows[0].contractor).toBe('US Payer');
    expect(rows[0].performer).toBe('John Performer');
  });

  test('curator (non-FD) → 403', async () => {
    const { g } = await savableGraph();
    expect(
      (await authed(`/api/v1/payments/${g.devId}/splits?month=${MONTH}`, curator.cookie)).status
    ).toBe(403);
  });
});
