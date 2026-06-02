import { monthlyEntries } from '@payrollinc/database/schema';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { db } from '../../db';
import { NotFoundError, ValidationError } from '../../lib/errors';
import { parseIfMatch } from '../../lib/guards';
import { requireRole } from '../../lib/rbac';
import { zValidator } from '../../lib/validator';
import { changeEntryStatus } from '../../services/payments/changeStatus';
import { deferEntry, undeferEntry } from '../../services/payments/defer';
import {
  createEntry,
  ensureMonthSeeded,
  listEntries,
  updateEntry,
} from '../../services/payments/entries';
import { getEntryGuards } from '../../services/payments/guards';
import { getReserve } from '../../services/payments/reserve';

/**
 * Payments sub-app (epic payroll-b7w), mounted at /api/v1/payments.
 *
 * F-16 (8uk): GET list (curator self-scope + first-open seed), POST create,
 * PATCH worked/adjustment/comment (If-Match). F-17/F-18/F-21 extend this same
 * sub-app (status/defer/guards) so all payments verbs live behind one mount.
 *
 * Request schemas use this app's zod (v4) to match @hono/zod-validator (mirrors
 * the canonical @payrollinc/shared payments contracts, which are zod v3).
 */

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** 'YYYY-MM' → 'YYYY-MM-01' (ED-008 / INV-27 anchor). */
function monthToFirst(month: string): string {
  return `${month}-01`;
}

const monthQuerySchema = z.object({
  month: z.string().regex(MONTH_RE, 'месяц должен быть в формате YYYY-MM'),
  range: z
    .union([z.literal('true'), z.literal('false'), z.boolean()])
    .optional()
    .transform((v) => v === true || v === 'true'),
  end_month: z.string().regex(MONTH_RE).optional(),
});

const createSchema = z
  .object({
    assignment_id: z.string().min(1),
    month: z.string().regex(MONTH_RE),
  })
  .strict();

const workedStr = z.string().regex(/^-?\d+(\.\d{1,2})?$/);
const adjustmentStr = z.string().regex(/^-?\d+(\.\d{1,4})?$/);
const patchSchema = z
  .object({
    worked: workedStr.optional(),
    adjustment: adjustmentStr.optional(),
    comment: z.string().nullable().optional(),
  })
  .strict();

const statusChangeSchema = z
  .object({
    to: z.enum(['not_ready', 'ready', 'deferred', 'payment_ready', 'paid']),
  })
  .strict();

const deferBodySchema = z.object({ deferred_to_month: z.string().regex(MONTH_RE) }).strict();

/** Load an entry; enforce curator ownership (G-01) → NotFound (404) if foreign. */
async function loadOwnedEntry(id: string, user: { id: string; role?: string | null }) {
  const [entry] = await db.select().from(monthlyEntries).where(eq(monthlyEntries.id, id)).limit(1);
  if (!entry) {
    throw new NotFoundError();
  }
  // Ownership scope: a curator may only touch own rows; a foreign id is 404 (not
  // 403) to avoid leaking existence. FD is unscoped.
  if (user.role === 'curator' && entry.curatorUserId !== user.id) {
    throw new NotFoundError();
  }
  return entry;
}

export const paymentsRoutes = new Hono()
  .use('*', requireRole('curator', 'fd'))
  // GET /payments?month=…[&range&end_month] — curator self-scope + first-open seed.
  .get('/', zValidator('query', monthQuerySchema), async (c) => {
    const { month, range, end_month } = c.req.valid('query');
    const user = c.get('user')!;
    const monthDate = monthToFirst(month);
    const endMonthDate = end_month ? monthToFirst(end_month) : undefined;

    // Curator: auto-scope to self (G-01) and seed on first single-month open.
    const curatorUserId = user.id;
    if (user.role === 'curator' && !range) {
      await ensureMonthSeeded(db, { curatorUserId, month: monthDate, userId: user.id });
    }
    const entries = await listEntries(db, {
      curatorUserId,
      month: monthDate,
      endMonth: endMonthDate,
    });

    // Reserve panel (F-18): single-month curator view only; omitted for range.
    if (user.role === 'curator' && !range) {
      const reserve = await getReserve(db, { curatorUserId, month: monthDate });
      return c.json({ entries, reserve });
    }
    return c.json({ entries });
  })
  // POST /payments — curator-only explicit create.
  .post('/', requireRole('curator'), zValidator('json', createSchema), async (c) => {
    const { assignment_id, month } = c.req.valid('json');
    const user = c.get('user')!;
    const row = await createEntry(db, {
      assignmentId: assignment_id,
      month: monthToFirst(month),
      userId: user.id,
    });
    return c.json(row, 201);
  })
  // PATCH /payments/:id — curator-only worked/adjustment/comment edit (If-Match).
  .patch('/:id', requireRole('curator'), zValidator('json', patchSchema), async (c) => {
    const user = c.get('user')!;
    const id = c.req.param('id');
    const expectedVersion = parseIfMatch(c);
    await loadOwnedEntry(id, user); // 404 on foreign / missing (G-01)
    const patch = c.req.valid('json');
    if (Object.keys(patch).length === 0) {
      throw new ValidationError('Нет полей для обновления');
    }
    const row = await updateEntry(db, { id, expectedVersion, patch, userId: user.id });
    return c.json(row);
  })
  // PATCH /payments/:id/status — role-aware status transition (eg8, F-17). Both
  // curator + fd pass requireRole; the §G-19 matrix (not RBAC) enforces actor —
  // a curator asking for an FD-only target gets 422, not 403. `from` is resolved
  // from the loaded entry, never the body.
  .patch('/:id/status', zValidator('json', statusChangeSchema), async (c) => {
    const user = c.get('user')!;
    const id = c.req.param('id');
    const expectedVersion = parseIfMatch(c);
    const entry = await loadOwnedEntry(id, user); // 404 on foreign / missing (G-01)
    const { to } = c.req.valid('json');
    const row = await changeEntryStatus(db, {
      entryId: id,
      from: entry.paymentStatus,
      to,
      expectedVersion,
      role: user.role ?? '',
      userId: user.id,
    });
    return c.json(row);
  })
  // POST /payments/:id/defer — defer a payment (3xp, F-18). Curator on own
  // entries (G-02) + FD on any; If-Match; defer-guard inside FOR UPDATE.
  .post('/:id/defer', zValidator('json', deferBodySchema), async (c) => {
    const user = c.get('user')!;
    const id = c.req.param('id');
    const expectedVersion = parseIfMatch(c);
    await loadOwnedEntry(id, user); // 404 on foreign (curator) / missing
    const { deferred_to_month } = c.req.valid('json');
    const row = await deferEntry(db, {
      entryId: id,
      deferredToMonth: monthToFirst(deferred_to_month),
      expectedVersion,
      role: user.role ?? '',
      userId: user.id,
    });
    return c.json(row);
  })
  // DELETE /payments/:id/defer — un-defer (E5, curator-only). If-Match.
  .delete('/:id/defer', requireRole('curator'), async (c) => {
    const user = c.get('user')!;
    const id = c.req.param('id');
    const expectedVersion = parseIfMatch(c);
    await loadOwnedEntry(id, user); // 404 on foreign / missing (G-01)
    const row = await undeferEntry(db, { entryId: id, expectedVersion, userId: user.id });
    return c.json(row);
  })
  // GET /payments/:id/guards — read-only G-19 hint bundle (2l5, F-21). Pure
  // read: no version bump, no If-Match. Curator ownership (G-01) → 404 on foreign.
  .get('/:id/guards', async (c) => {
    const user = c.get('user')!;
    const id = c.req.param('id');
    const entry = await loadOwnedEntry(id, user); // 404 on foreign / missing
    const role = user.role === 'fd' ? 'fd' : 'curator';
    const guards = await getEntryGuards(db, entry, role);
    return c.json(guards);
  });
