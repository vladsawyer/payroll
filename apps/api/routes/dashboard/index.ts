import { Hono } from 'hono';
import { z } from 'zod';
import { requireRole } from '../../lib/rbac';
import { zValidator } from '../../lib/validator';
import { getDashboard } from '../../services/dashboard';

/**
 * FD dashboard (F-31 / payroll-c85), mounted at /api/v1/dashboard.
 *
 * RBAC: FD-only read (UR-31) — finance-wide, no curator scoping. The single
 * `?month=YYYY-MM` query is optional (defaulted to the current month
 * server-side). The query schema uses this app's zod (v4) to match
 * @hono/zod-validator — the shared `dashboardQuerySchema` (zod v3) is the
 * canonical contract; this mirrors it. `zValidator` returns 422 on a malformed
 * month (project-wide validation contract, INV-14).
 */

// Calendar-valid YYYY-MM (rejects e.g. 2026-13), matching the rest of the API.
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const querySchema = z.object({ month: z.string().regex(MONTH_RE).optional() }).strict();

export const dashboardRoutes = new Hono()
  .use('*', requireRole('fd'))
  .get('/', zValidator('query', querySchema), async (c) => {
    const { month } = c.req.valid('query');
    const data = await getDashboard(month);
    return c.json(data);
  });
