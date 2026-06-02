import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { dashboardResponseSchema } from '@payrollinc/shared';
import { truncatePayments } from '../../services/payments/__fixtures__/payments-fixtures';
import { type SeededUser, seedUserWithSession } from '../../test-helpers/auth';

/**
 * Dashboard route integration (F-31 / payroll-c85). Real Better-Auth sessions
 * drive the FD-only guard (UR-31) and the query validation at the boundary.
 */

const app = (await import('../../app')).default;

let fd: SeededUser;
let curator: SeededUser;
let docrole: SeededUser;

beforeAll(async () => {
  await truncatePayments();
  fd = await seedUserWithSession('fd');
  curator = await seedUserWithSession('curator');
  docrole = await seedUserWithSession('docrole');
});

afterAll(async () => {
  await fd.cleanup();
  await curator.cleanup();
  await docrole.cleanup();
});

function authed(path: string, cookie: string) {
  return app.request(path, { headers: { cookie } });
}

describe('GET /dashboard RBAC (TDD #10,#11)', () => {
  test('curator → 403', async () => {
    expect((await authed('/api/v1/dashboard?month=2026-06', curator.cookie)).status).toBe(403);
  });

  test('docrole → 403', async () => {
    expect((await authed('/api/v1/dashboard?month=2026-06', docrole.cookie)).status).toBe(403);
  });

  test('unauthenticated → 401', async () => {
    expect((await app.request('/api/v1/dashboard?month=2026-06')).status).toBe(401);
  });

  test('fd → 200 and a body that parses dashboardResponseSchema', async () => {
    const res = await authed('/api/v1/dashboard?month=2026-06', fd.cookie);
    expect(res.status).toBe(200);
    const body = await res.json();
    const parsed = dashboardResponseSchema.parse(body);
    expect(parsed.month).toBe('2026-06');
    expect(parsed.byStatus).toHaveLength(5);
    expect(Array.isArray(parsed.byCurrency)).toBe(true);
    expect(Array.isArray(parsed.edoPending)).toBe(true);
  });
});

describe('GET /dashboard query validation (TDD #12)', () => {
  test('malformed month → 422 (project validation contract)', async () => {
    const res = await authed('/api/v1/dashboard?month=2026-6', fd.cookie);
    expect(res.status).toBe(422);
  });

  test('omitted month → 200, echoes the current month', async () => {
    const res = await authed('/api/v1/dashboard', fd.cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { month: string };
    const now = new Date();
    const expected = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    expect(body.month).toBe(expected);
  });
});
