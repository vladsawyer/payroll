import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { monthlyEntries } from '@payrollinc/database/schema';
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
 * payroll-8uk routes integration — RBAC, curator auto-scope + seed, POST create
 * (INV-2 422), PATCH If-Match (409/422/428), ownership (404). Drives the Hono
 * app in-process via app.request with a real Better-Auth session cookie.
 */

const app = (await import('../../app')).default;
const MONTH = '2026-06';
const MONTH_DATE = '2026-06-01';

let curator: SeededUser;
let curator2: SeededUser;
let fd: SeededUser;

beforeAll(async () => {
  curator = await seedUserWithSession('curator');
  curator2 = await seedUserWithSession('curator');
  fd = await seedUserWithSession('fd');
});
afterAll(async () => {
  await truncatePayments();
  await curator.cleanup();
  await curator2.cleanup();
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

describe('GET /payments', () => {
  test('G26: curator auto-scopes to self + seeds first open; non-curator/fd → 403 for docrole', async () => {
    await seedGraph({ curatorUserId: curator.id }); // active assignment, no entries yet
    const res = await authed(`/api/v1/payments?month=${MONTH}`, curator.cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { entries: { curatorUserId: string }[] };
    // seeded one entry from the active assignment
    expect(body.entries.length).toBe(1);
    expect(body.entries[0].curatorUserId).toBe(curator.id);
    // fd may read (role allowed); unauthenticated → 401
    expect((await authed(`/api/v1/payments?month=${MONTH}`, fd.cookie)).status).toBe(200);
    expect((await app.request(`/api/v1/payments?month=${MONTH}`)).status).toBe(401);
  });

  test('G26b: curator sees only own entries (G-01)', async () => {
    const gMine = await seedGraph({ curatorUserId: curator.id });
    const gOther = await seedGraph({ curatorUserId: curator2.id });
    await seedEntry({ curatorUserId: curator.id, graph: gMine, month: MONTH_DATE });
    await seedEntry({ curatorUserId: curator2.id, graph: gOther, month: MONTH_DATE });
    const res = await authed(`/api/v1/payments?month=${MONTH}`, curator.cookie);
    const body = (await res.json()) as { entries: { curatorUserId: string }[] };
    expect(body.entries.every((e) => e.curatorUserId === curator.id)).toBe(true);
  });

  test('G35-query: invalid month → 422', async () => {
    expect((await authed('/api/v1/payments?month=2026-13', curator.cookie)).status).toBe(422);
    expect((await authed('/api/v1/payments', curator.cookie)).status).toBe(422);
  });
});

describe('POST /payments', () => {
  test('G27: curator-only 201; fd → 403; duplicate triple → 422', async () => {
    const g = await seedGraph({ curatorUserId: curator.id });
    const res = await authed('/api/v1/payments', curator.cookie, {
      method: 'POST',
      body: JSON.stringify({ assignment_id: g.assignmentId, month: MONTH }),
    });
    expect(res.status).toBe(201);
    const row = (await res.json()) as { devId: string; curatorUserId: string };
    expect(row.devId).toBe(g.devId);

    // fd forbidden
    const gfd = await seedGraph({ curatorUserId: curator.id });
    expect(
      (
        await authed('/api/v1/payments', fd.cookie, {
          method: 'POST',
          body: JSON.stringify({ assignment_id: gfd.assignmentId, month: MONTH }),
        })
      ).status
    ).toBe(403);

    // duplicate triple → 422
    const dup = await authed('/api/v1/payments', curator.cookie, {
      method: 'POST',
      body: JSON.stringify({ assignment_id: g.assignmentId, month: MONTH }),
    });
    expect(dup.status).toBe(422);
  });
});

describe('PATCH /payments/:id', () => {
  async function ownEntry(): Promise<{ g: GraphIds; id: string }> {
    const g = await seedGraph({ curatorUserId: curator.id });
    const id = await seedEntry({ curatorUserId: curator.id, graph: g, month: MONTH_DATE });
    return { g, id };
  }

  test('G28: If-Match required; mismatch → 409; valid → 200', async () => {
    const { id } = await ownEntry();
    // missing If-Match → 428
    const noMatch = await authed(`/api/v1/payments/${id}`, curator.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ worked: '5' }),
    });
    expect(noMatch.status).toBe(428);
    // mismatch → 409
    const stale = await authed(`/api/v1/payments/${id}`, curator.cookie, {
      method: 'PATCH',
      headers: { 'If-Match': '99' },
      body: JSON.stringify({ worked: '5' }),
    });
    expect(stale.status).toBe(409);
    // valid → 200
    const ok = await authed(`/api/v1/payments/${id}`, curator.cookie, {
      method: 'PATCH',
      headers: { 'If-Match': '1' },
      body: JSON.stringify({ worked: '5' }),
    });
    expect(ok.status).toBe(200);
    const row = (await ok.json()) as { worked: string; version: number };
    expect(Number(row.worked)).toBe(5);
    expect(row.version).toBe(2);
  });

  test('G28b: forbidden field payment_status → 422 at validation', async () => {
    const { id } = await ownEntry();
    const res = await authed(`/api/v1/payments/${id}`, curator.cookie, {
      method: 'PATCH',
      headers: { 'If-Match': '1' },
      body: JSON.stringify({ payment_status: 'paid' }),
    });
    expect(res.status).toBe(422);
  });

  test('G29: PATCH on a locked entry → 422', async () => {
    const g = await seedGraph({ curatorUserId: curator.id });
    const id = await seedEntry({
      curatorUserId: curator.id,
      graph: g,
      month: MONTH_DATE,
      status: 'payment_ready',
    });
    const res = await authed(`/api/v1/payments/${id}`, curator.cookie, {
      method: 'PATCH',
      headers: { 'If-Match': '1' },
      body: JSON.stringify({ worked: '5' }),
    });
    expect(res.status).toBe(422);
  });

  test('G30: curator cannot PATCH another curator’s entry → 404', async () => {
    const g = await seedGraph({ curatorUserId: curator2.id });
    const id = await seedEntry({ curatorUserId: curator2.id, graph: g, month: MONTH_DATE });
    const res = await authed(`/api/v1/payments/${id}`, curator.cookie, {
      method: 'PATCH',
      headers: { 'If-Match': '1' },
      body: JSON.stringify({ worked: '5' }),
    });
    expect(res.status).toBe(404);
    // unchanged
    const [row] = await db.select().from(monthlyEntries).where(eq(monthlyEntries.id, id));
    expect(Number(row.worked)).toBe(0);
  });
});

describe('PATCH /payments/:id/status (eg8)', () => {
  async function readyRates() {
    await seedRates({ month: MONTH_DATE, workDays: 20, currencies: { USD: { rate: '90' } } });
  }

  test('F33: role-aware via matrix — curator FD-only target → 422 (not 403)', async () => {
    const g = await seedGraph({ curatorUserId: curator.id });
    const id = await seedEntry({
      curatorUserId: curator.id,
      graph: g,
      month: MONTH_DATE,
      status: 'ready',
    });
    // curator asking ready→payment_ready (FD-only E6) → 422
    const res = await authed(`/api/v1/payments/${id}/status`, curator.cookie, {
      method: 'PATCH',
      headers: { 'If-Match': '1' },
      body: JSON.stringify({ to: 'payment_ready' }),
    });
    expect(res.status).toBe(422);
  });

  test('F34: If-Match required; mismatch → 409; valid → 200', async () => {
    await readyRates();
    const g = await seedGraph({
      curatorUserId: curator.id,
      rateCurrency: 'USD',
      payoutCurrency: 'USD',
    });
    const id = await seedEntry({ curatorUserId: curator.id, graph: g, month: MONTH_DATE });
    // missing If-Match → 428
    expect(
      (
        await authed(`/api/v1/payments/${id}/status`, curator.cookie, {
          method: 'PATCH',
          body: JSON.stringify({ to: 'ready' }),
        })
      ).status
    ).toBe(428);
    // mismatch → 409
    expect(
      (
        await authed(`/api/v1/payments/${id}/status`, curator.cookie, {
          method: 'PATCH',
          headers: { 'If-Match': '99' },
          body: JSON.stringify({ to: 'ready' }),
        })
      ).status
    ).toBe(409);
    // valid → 200
    const ok = await authed(`/api/v1/payments/${id}/status`, curator.cookie, {
      method: 'PATCH',
      headers: { 'If-Match': '1' },
      body: JSON.stringify({ to: 'ready' }),
    });
    expect(ok.status).toBe(200);
    const row = (await ok.json()) as { paymentStatus: string };
    expect(row.paymentStatus).toBe('ready');
  });

  test('F35: unknown status value → 422 at validation', async () => {
    const g = await seedGraph({ curatorUserId: curator.id });
    const id = await seedEntry({ curatorUserId: curator.id, graph: g, month: MONTH_DATE });
    const res = await authed(`/api/v1/payments/${id}/status`, curator.cookie, {
      method: 'PATCH',
      headers: { 'If-Match': '1' },
      body: JSON.stringify({ to: 'bogus' }),
    });
    expect(res.status).toBe(422);
  });

  test('F36: 422 body carries guard reason (E6 blocked_reason)', async () => {
    const g = await seedGraph({ curatorUserId: curator.id });
    const id = await seedEntry({
      curatorUserId: curator.id,
      graph: g,
      month: MONTH_DATE,
      status: 'ready',
      withPerformer: false,
    });
    const res = await authed(`/api/v1/payments/${id}/status`, fd.cookie, {
      method: 'PATCH',
      headers: { 'If-Match': '1' },
      body: JSON.stringify({ to: 'payment_ready' }),
    });
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('Не выбран получатель');
  });

  test('F37: curator status change scoped to own entry → 404', async () => {
    const g = await seedGraph({ curatorUserId: curator2.id });
    const id = await seedEntry({
      curatorUserId: curator2.id,
      graph: g,
      month: MONTH_DATE,
      status: 'ready',
    });
    const res = await authed(`/api/v1/payments/${id}/status`, curator.cookie, {
      method: 'PATCH',
      headers: { 'If-Match': '1' },
      body: JSON.stringify({ to: 'not_ready' }),
    });
    expect(res.status).toBe(404);
  });
});

describe('defer routes (3xp)', () => {
  test('R20: POST /defer curator on own → 200; missing month → 422', async () => {
    const g = await seedGraph({ curatorUserId: curator.id });
    const id = await seedEntry({ curatorUserId: curator.id, graph: g, month: MONTH_DATE });
    const ok = await authed(`/api/v1/payments/${id}/defer`, curator.cookie, {
      method: 'POST',
      headers: { 'If-Match': '1' },
      body: JSON.stringify({ deferred_to_month: '2026-07' }),
    });
    expect(ok.status).toBe(200);
    const row = (await ok.json()) as { paymentStatus: string; deferredToMonth: string };
    expect(row.paymentStatus).toBe('deferred');
    expect(row.deferredToMonth).toBe('2026-07-01');

    // missing deferred_to_month → 422
    const g2 = await seedGraph({ curatorUserId: curator.id });
    const id2 = await seedEntry({ curatorUserId: curator.id, graph: g2, month: MONTH_DATE });
    const bad = await authed(`/api/v1/payments/${id2}/defer`, curator.cookie, {
      method: 'POST',
      headers: { 'If-Match': '1' },
      body: JSON.stringify({}),
    });
    expect(bad.status).toBe(422);
  });

  test('R21: curator deferring another curator’s entry → 404; FD may defer any', async () => {
    const g = await seedGraph({ curatorUserId: curator2.id });
    // FD defer is E7 (ready→deferred), so seed a `ready` entry.
    const id = await seedEntry({
      curatorUserId: curator2.id,
      graph: g,
      month: MONTH_DATE,
      status: 'ready',
    });
    const res = await authed(`/api/v1/payments/${id}/defer`, curator.cookie, {
      method: 'POST',
      headers: { 'If-Match': '1' },
      body: JSON.stringify({ deferred_to_month: '2026-07' }),
    });
    expect(res.status).toBe(404);
    // FD may defer any (E7 from ready)
    const fdRes = await authed(`/api/v1/payments/${id}/defer`, fd.cookie, {
      method: 'POST',
      headers: { 'If-Match': '1' },
      body: JSON.stringify({ deferred_to_month: '2026-07' }),
    });
    expect(fdRes.status).toBe(200);
  });

  test('R22/R23: 422 with guard message when ready split exists; If-Match mismatch → 409', async () => {
    const g = await seedGraph({ curatorUserId: curator.id });
    const id = await seedEntry({
      curatorUserId: curator.id,
      graph: g,
      month: MONTH_DATE,
      status: 'ready',
    });
    await seedSplit({ graph: g, month: MONTH_DATE, status: 'payment_ready' });
    const blocked = await authed(`/api/v1/payments/${id}/defer`, curator.cookie, {
      method: 'POST',
      headers: { 'If-Match': '1' },
      body: JSON.stringify({ deferred_to_month: '2026-07' }),
    });
    expect(blocked.status).toBe(422);

    // mismatch → 409 (use an entry without the blocking split)
    const g2 = await seedGraph({ curatorUserId: curator.id });
    const id2 = await seedEntry({ curatorUserId: curator.id, graph: g2, month: MONTH_DATE });
    const stale = await authed(`/api/v1/payments/${id2}/defer`, curator.cookie, {
      method: 'POST',
      headers: { 'If-Match': '99' },
      body: JSON.stringify({ deferred_to_month: '2026-07' }),
    });
    expect(stale.status).toBe(409);
  });

  test('R24: DELETE /defer curator-only → 200; FD → 403; non-deferred → 409', async () => {
    const g = await seedGraph({ curatorUserId: curator.id });
    const id = await seedEntry({
      curatorUserId: curator.id,
      graph: g,
      month: MONTH_DATE,
      status: 'deferred',
      deferredToMonth: '2026-07-01',
    });
    const ok = await authed(`/api/v1/payments/${id}/defer`, curator.cookie, {
      method: 'DELETE',
      headers: { 'If-Match': '1' },
    });
    expect(ok.status).toBe(200);
    const row = (await ok.json()) as { paymentStatus: string; deferredToMonth: string | null };
    expect(row.paymentStatus).toBe('not_ready');
    expect(row.deferredToMonth).toBeNull();

    // FD calling DELETE → 403 (E5 curator-only)
    const g2 = await seedGraph({ curatorUserId: curator.id });
    const id2 = await seedEntry({
      curatorUserId: curator.id,
      graph: g2,
      month: MONTH_DATE,
      status: 'deferred',
      deferredToMonth: '2026-07-01',
    });
    expect(
      (
        await authed(`/api/v1/payments/${id2}/defer`, fd.cookie, {
          method: 'DELETE',
          headers: { 'If-Match': '1' },
        })
      ).status
    ).toBe(403);

    // non-deferred → 409
    const g3 = await seedGraph({ curatorUserId: curator.id });
    const id3 = await seedEntry({ curatorUserId: curator.id, graph: g3, month: MONTH_DATE });
    expect(
      (
        await authed(`/api/v1/payments/${id3}/defer`, curator.cookie, {
          method: 'DELETE',
          headers: { 'If-Match': '1' },
        })
      ).status
    ).toBe(409);
  });

  test('R25/R26: GET includes reserve for single-month curator; OMITS for range', async () => {
    const g = await seedGraph({ curatorUserId: curator.id });
    await seedEntry({
      curatorUserId: curator.id,
      graph: g,
      month: MONTH_DATE,
      status: 'deferred',
      deferredToMonth: '2026-07-01',
    });
    const single = await authed(`/api/v1/payments?month=${MONTH}`, curator.cookie);
    const sBody = (await single.json()) as { reserve?: { outgoing: unknown[] } };
    expect(sBody.reserve).toBeDefined();
    expect(sBody.reserve!.outgoing.length).toBe(1);

    const ranged = await authed(
      `/api/v1/payments?month=${MONTH}&range=true&end_month=2026-08`,
      curator.cookie
    );
    const rBody = (await ranged.json()) as { reserve?: unknown };
    expect(rBody.reserve).toBeUndefined();
  });
});

describe('GET /payments/:id/guards (2l5)', () => {
  type Guards = {
    is_rates_ready: { ready: boolean; missing: string[] };
    blocked_reason: string | null;
    entry_edit_locked: boolean;
    locked_for_reset: boolean;
    allowed_transitions: { to: string; disabled: boolean }[];
  };

  test('D13: 200 with the bundle, read-only (version unchanged)', async () => {
    const g = await seedGraph({ curatorUserId: curator.id });
    const id = await seedEntry({ curatorUserId: curator.id, graph: g, month: MONTH_DATE });
    const res = await authed(`/api/v1/payments/${id}/guards`, curator.cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Guards;
    expect(typeof body.entry_edit_locked).toBe('boolean');
    expect(Array.isArray(body.is_rates_ready.missing)).toBe(true);
    const [row] = await db.select().from(monthlyEntries).where(eq(monthlyEntries.id, id));
    expect(row.version).toBe(1); // unchanged
  });

  test('D14: curator ownership — foreign entry → 404; FD may read any', async () => {
    const g = await seedGraph({ curatorUserId: curator2.id });
    const id = await seedEntry({ curatorUserId: curator2.id, graph: g, month: MONTH_DATE });
    expect((await authed(`/api/v1/payments/${id}/guards`, curator.cookie)).status).toBe(404);
    expect((await authed(`/api/v1/payments/${id}/guards`, fd.cookie)).status).toBe(200);
  });

  test('D16: unknown entry id → 404', async () => {
    expect((await authed('/api/v1/payments/nope/guards', curator.cookie)).status).toBe(404);
  });

  test('D17: disabled flags predict the PATCH outcome (≥2 cases)', async () => {
    // case 1: rates not ready → `ready` disabled → PATCH status to ready 422
    const g = await seedGraph({ curatorUserId: curator.id });
    const id = await seedEntry({ curatorUserId: curator.id, graph: g, month: MONTH_DATE });
    const guards1 = (await (
      await authed(`/api/v1/payments/${id}/guards`, curator.cookie)
    ).json()) as Guards;
    const readyOpt = guards1.allowed_transitions.find((t) => t.to === 'ready');
    expect(readyOpt?.disabled).toBe(true);
    const patch1 = await authed(`/api/v1/payments/${id}/status`, curator.cookie, {
      method: 'PATCH',
      headers: { 'If-Match': '1' },
      body: JSON.stringify({ to: 'ready' }),
    });
    expect(patch1.status).toBe(422); // prediction holds

    // case 2: blocked_reason → payment_ready disabled → PATCH (fd) 422
    const gb = await seedGraph({ curatorUserId: curator.id, withContractor: false });
    const idb = await seedEntry({
      curatorUserId: curator.id,
      graph: gb,
      month: MONTH_DATE,
      status: 'ready',
    });
    const guards2 = (await (
      await authed(`/api/v1/payments/${idb}/guards`, fd.cookie)
    ).json()) as Guards;
    expect(guards2.allowed_transitions.find((t) => t.to === 'payment_ready')?.disabled).toBe(true);
    const patch2 = await authed(`/api/v1/payments/${idb}/status`, fd.cookie, {
      method: 'PATCH',
      headers: { 'If-Match': '1' },
      body: JSON.stringify({ to: 'payment_ready' }),
    });
    expect(patch2.status).toBe(422); // prediction holds
  });
});
