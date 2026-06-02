import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { monthlyEntries } from '@payrollinc/database/schema';
import { eq } from 'drizzle-orm';
import { db } from '../../db';
import {
  seedClientProject,
  seedMember,
  seedTsEntry,
  truncateTimesheet,
} from '../../services/timesheet/__fixtures__/timesheet-fixtures';
import { type SeededUser, seedUserWithSession } from '../../test-helpers/auth';

/**
 * payroll-nat routes integration — POST .../sync-to-payments. Mandatory
 * Idempotency-Key header (4xx if absent), requireRole(['curator']), month
 * validation, 200 result, 409 (conflict_hash/in_progress), replay-over-HTTP.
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
  await truncateTimesheet();
  await curator.cleanup();
  await fd.cleanup();
});
beforeEach(async () => {
  await truncateTimesheet();
});

function authed(path: string, cookie: string, init: RequestInit = {}) {
  return app.request(path, {
    ...init,
    headers: { 'content-type': 'application/json', cookie, ...(init.headers ?? {}) },
  });
}

async function seedOneMemberWithHours() {
  const cp = await seedClientProject({ curatorUserId: curator.id });
  const m = await seedMember({ ...cp, curatorUserId: curator.id, rateType: 'hourly' });
  await seedTsEntry({
    projectId: cp.projectId,
    teamMemberId: m.memberId,
    month: MONTH_DATE,
    days: { '1': 8 },
    updatedBy: curator.id,
  });
  return cp;
}

describe('POST /clients/:id/timesheet/sync-to-payments', () => {
  test('C32: missing Idempotency-Key → 4xx', async () => {
    const cp = await seedOneMemberWithHours();
    const res = await authed(
      `/api/v1/clients/${cp.clientId}/timesheet/sync-to-payments?month=${MONTH}`,
      curator.cookie,
      { method: 'POST' }
    );
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });

  test('C33: happy path 200 with {created,updated,skipped,errors}', async () => {
    const cp = await seedOneMemberWithHours();
    const res = await authed(
      `/api/v1/clients/${cp.clientId}/timesheet/sync-to-payments?month=${MONTH}`,
      curator.cookie,
      { method: 'POST', headers: { 'Idempotency-Key': crypto.randomUUID() } }
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { created: number; errors: unknown[] };
    expect(body.created).toBe(1);
    expect(Array.isArray(body.errors)).toBe(true);
  });

  test('C34: requireRole curator-only; fd → 403', async () => {
    const cp = await seedOneMemberWithHours();
    const res = await authed(
      `/api/v1/clients/${cp.clientId}/timesheet/sync-to-payments?month=${MONTH}`,
      fd.cookie,
      { method: 'POST', headers: { 'Idempotency-Key': crypto.randomUUID() } }
    );
    expect(res.status).toBe(403);
  });

  test('C35: invalid/missing month → 422', async () => {
    const cp = await seedOneMemberWithHours();
    expect(
      (
        await authed(`/api/v1/clients/${cp.clientId}/timesheet/sync-to-payments`, curator.cookie, {
          method: 'POST',
          headers: { 'Idempotency-Key': crypto.randomUUID() },
        })
      ).status
    ).toBe(422);
    expect(
      (
        await authed(
          `/api/v1/clients/${cp.clientId}/timesheet/sync-to-payments?month=2026-6`,
          curator.cookie,
          { method: 'POST', headers: { 'Idempotency-Key': crypto.randomUUID() } }
        )
      ).status
    ).toBe(422);
  });

  test('C37: replay over HTTP — two identical POSTs, side-effect applied once', async () => {
    const cp = await seedOneMemberWithHours();
    const key = crypto.randomUUID();
    const url = `/api/v1/clients/${cp.clientId}/timesheet/sync-to-payments?month=${MONTH}`;
    const r1 = await authed(url, curator.cookie, {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
    });
    const b1 = await r1.json();
    const r2 = await authed(url, curator.cookie, {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
    });
    const b2 = await r2.json();
    expect(r2.status).toBe(200);
    expect(b2).toEqual(b1);
    const rows = await db.select().from(monthlyEntries).where(eq(monthlyEntries.month, MONTH_DATE));
    expect(rows.length).toBe(1); // applied once
  });

  test('C36: same key different month → 409 (serialised by app.onError)', async () => {
    const cp = await seedOneMemberWithHours();
    const key = crypto.randomUUID();
    await authed(
      `/api/v1/clients/${cp.clientId}/timesheet/sync-to-payments?month=${MONTH}`,
      curator.cookie,
      {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
      }
    );
    const res = await authed(
      `/api/v1/clients/${cp.clientId}/timesheet/sync-to-payments?month=2026-07`,
      curator.cookie,
      { method: 'POST', headers: { 'Idempotency-Key': key } }
    );
    expect(res.status).toBe(409);
  });
});
