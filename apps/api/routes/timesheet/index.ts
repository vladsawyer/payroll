import { Hono } from 'hono';
import { z } from 'zod';
import { db } from '../../db';
import { ValidationError } from '../../lib/errors';
import { parseIfMatch } from '../../lib/guards';
import { requireRole } from '../../lib/rbac';
import { zValidator } from '../../lib/validator';
import { getClientTimesheet, upsertEntry } from '../../services/timesheet/grid';
import { syncToPayments } from '../../services/timesheet/sync';

/**
 * Timesheet sub-app (payroll-cd8 / F-22 + payroll-nat / F-23), mounted at
 * /api/v1/clients/:id/timesheet.
 *
 * The path is rooted on the CLIENT (UR-22/23). The grid GET returns one grid per
 * project of the client; PATCH upserts one member's day map (If-Match optimistic
 * concurrency). Shared module (G-01): curator+fd both read, NO per-curator row
 * scoping.
 *
 * RegExpRouter note: this mounts under `/clients/:id/...`, the SAME position-1
 * param name (`:id`) the `clientRoutes` mount uses — mixing param names at one
 * path position throws RegExpRouter's UnsupportedPathError (which silently
 * shadows the sibling `/auth/**` wildcard). Keep the `:id` name consistent.
 *
 * Request schemas use this app's zod (v4) to match @hono/zod-validator (mirrors
 * the canonical @payrollinc/shared contracts, which are zod v3).
 */

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const dayKey = z.string().regex(/^([1-9]|[12]\d|3[01])$/);
const daysMapSchema = z.record(dayKey, z.number().min(0).max(24).multipleOf(0.5));
const upsertSchema = z.object({ days: daysMapSchema }).strict();
const monthQuerySchema = z.object({ month: z.string().regex(MONTH_RE) }).strict();

export const timesheetRoutes = new Hono()
  .use('*', requireRole('curator', 'fd'))
  // GET /clients/:id/timesheet?month=YYYY-MM → one grid per project of the client.
  .get('/', zValidator('query', monthQuerySchema), async (c) => {
    const clientId = c.req.param('id') as string; // always present (parent mount param)
    const { month } = c.req.valid('query');
    const result = await getClientTimesheet(db, { clientId, month });
    return c.json(result);
  })
  // POST /clients/:id/timesheet/sync-to-payments?month=YYYY-MM — the curator's
  // «→ В выплаты» action (curator-only). The Idempotency-Key header is REQUIRED
  // (UR-23 / FINDING-009): absent → 422 BEFORE any work (the same click reuses
  // its key for true idempotency). A ConflictError (hash/in_progress) is
  // serialised to 409 by app.onError.
  .post(
    '/sync-to-payments',
    requireRole('curator'),
    zValidator('query', monthQuerySchema),
    async (c) => {
      const user = c.get('user')!;
      const clientId = c.req.param('id') as string; // always present (parent mount param)
      const { month } = c.req.valid('query');
      const idempotencyKey = c.req.header('Idempotency-Key');
      if (!idempotencyKey) {
        throw new ValidationError('Требуется заголовок Idempotency-Key');
      }
      const { result, statusCode } = await syncToPayments(db, {
        clientId,
        month,
        idempotencyKey,
        userId: user.id,
      });
      return c.json(result, statusCode as 200);
    }
  )
  // PATCH /clients/:id/timesheet/:projectId/:teamMemberId?month=YYYY-MM (If-Match).
  .patch(
    '/:projectId/:teamMemberId',
    zValidator('query', monthQuerySchema),
    zValidator('json', upsertSchema),
    async (c) => {
      const user = c.get('user')!;
      const projectId = c.req.param('projectId');
      const teamMemberId = c.req.param('teamMemberId');
      const { month } = c.req.valid('query');
      const { days } = c.req.valid('json');
      const expectedVersion = parseIfMatch(c);
      const row = await upsertEntry(db, {
        projectId,
        teamMemberId,
        month,
        days,
        userId: user.id,
        expectedVersion,
      });
      return c.json(row);
    }
  );
