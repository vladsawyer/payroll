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
import {
  buildSummary,
  getPayoutText,
  listPayoutRows,
} from '../../services/payments/payout-summary';
import { getReserve } from '../../services/payments/reserve';
import {
  createSplit,
  deleteSplits,
  listSplits,
  transitionSplit,
  updateSplitFields,
} from '../../services/payments/splits';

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

// ---- payroll-1uy split schemas (mirror @payrollinc/shared, this app's zod) --

const SPLIT_STATUS = ['not_ready', 'ready', 'payment_ready', 'paid'] as const;
const positiveMoneyStr = z
  .string()
  .regex(/^-?\d+(\.\d{1,4})?$/)
  .refine((v) => Number(v) > 0, 'amount must be > 0');
const splitsQuerySchema = z.object({ month: z.string().regex(MONTH_RE) }).strict();
const splitCreateSchema = z
  .object({
    contractorId: z.string().min(1),
    performerId: z.string().min(1),
    amount: positiveMoneyStr,
    currency: z.string().regex(/^[A-Za-z]{3}$/),
    payDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional(),
  })
  .strict();
const splitUpdateSchema = z
  .object({
    amount: positiveMoneyStr.optional(),
    currency: z
      .string()
      .regex(/^[A-Za-z]{3}$/)
      .optional(),
    payDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional(),
    // 4-value enum — `deferred` is absent (S7/INV-17): 422 at Zod before any DB write.
    status: z.enum(SPLIT_STATUS).optional(),
    expectedFrom: z.enum(SPLIT_STATUS).optional(),
    version: z.number().int().nonnegative().optional(),
  })
  .strict();

// ---- payroll-2pp FD payout summary schema -----------------------------------

const csv = z
  .string()
  .optional()
  .transform((v) => (v ? v.split(',').filter(Boolean) : undefined));
const summaryQuerySchema = z
  .object({
    month: z.string().regex(MONTH_RE),
    range: z
      .union([z.literal('true'), z.literal('false'), z.boolean()])
      .optional()
      .transform((v) => v === true || v === 'true'),
    end_month: z.string().regex(MONTH_RE).optional(),
    developer_ids: csv,
    project_ids: csv,
    payment_statuses: csv,
    payer_ids: csv,
    curator_ids: csv,
  })
  .strict();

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
  // GET /payments?month=…[&range&end_month][&filters] — role-branched (payroll-2pp).
  //   FD      → the all-curators payout summary `{ rows, groups, summary }` with
  //             composable MultiSelect filters; NO implicit curator self-scope.
  //   curator → the participant-curator entries list (G-01) + reserve panel.
  // One handler honours the BRD's single `/payments?range=…` contract (8uk/2pp).
  .get('/', zValidator('query', summaryQuerySchema), async (c) => {
    const q = c.req.valid('query');
    const user = c.get('user')!;
    const monthDate = monthToFirst(q.month);

    // FD branch: the payout summary (range + composable filters). `range=true`
    // requires `end_month` (else 422); range=false defaults endMonth to month.
    if (user.role === 'fd') {
      if (q.range && !q.end_month) {
        throw new ValidationError('Для диапазона укажите конечный месяц');
      }
      const endMonthDate = q.range && q.end_month ? monthToFirst(q.end_month) : monthDate;
      const rows = await listPayoutRows(db, {
        month: monthDate,
        endMonth: endMonthDate,
        developerIds: q.developer_ids,
        projectIds: q.project_ids,
        paymentStatuses: q.payment_statuses,
        payerIds: q.payer_ids,
        curatorIds: q.curator_ids,
      });
      return c.json(buildSummary(rows));
    }

    // Curator branch: auto-scope to self (G-01) + seed on first single-month open.
    const endMonthDate = q.range && q.end_month ? monthToFirst(q.end_month) : undefined;
    const curatorUserId = user.id;
    if (!q.range) {
      await ensureMonthSeeded(db, { curatorUserId, month: monthDate, userId: user.id });
    }
    const entries = await listEntries(db, {
      curatorUserId,
      month: monthDate,
      endMonth: endMonthDate,
    });
    if (!q.range) {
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
  })
  // ---- payroll-2pp: FD payout text (per-entry copyable выписка) ----
  // GET /payments/:id/payout-text — FD-only; reads payment_splits for the entry's
  // (month, dev_id), the authoritative routing record. (`:id` reused — Hono's
  // RegExpRouter requires ONE param name per path position; mixing `:id`/`:devId`
  // forces a LinearRouter fallback that shadows the sibling `/auth/**` mount.)
  .get('/:id/payout-text', requireRole('fd'), async (c) => {
    const entryId = c.req.param('id');
    const text = await getPayoutText(db, { entryId });
    return c.json({ text });
  })
  // ---- payroll-1uy: PaymentSplits (FD-only R/W) ----
  // `:id` here is the DEVELOPER id (the (month,dev_id) split aggregate key) —
  // same param name as the entry routes to keep the RegExpRouter single-regex.
  // GET /payments/:id/splits?month=YYYY-MM — FD aggregate list.
  .get('/:id/splits', requireRole('fd'), zValidator('query', splitsQuerySchema), async (c) => {
    const devId = c.req.param('id');
    const { month } = c.req.valid('query');
    const rows = await listSplits(db, { month: monthToFirst(month), devId });
    return c.json(rows);
  })
  // POST /payments/:id/splits?month=YYYY-MM (S0 / G-c) — FD create.
  .post(
    '/:id/splits',
    requireRole('fd'),
    zValidator('query', splitsQuerySchema),
    zValidator('json', splitCreateSchema),
    async (c) => {
      const user = c.get('user')!;
      const devId = c.req.param('id');
      const { month } = c.req.valid('query');
      const body = c.req.valid('json');
      const row = await createSplit(db, {
        month: monthToFirst(month),
        devId,
        body,
        userId: user.id,
      });
      return c.json(row, 201);
    }
  )
  // DELETE /payments/:id/splits?month=YYYY-MM (G-d / INV-18) — FD reset.
  .delete('/:id/splits', requireRole('fd'), zValidator('query', splitsQuerySchema), async (c) => {
    const user = c.get('user')!;
    const devId = c.req.param('id');
    const { month } = c.req.valid('query');
    const result = await deleteSplits(db, { month: monthToFirst(month), devId, userId: user.id });
    return c.json(result);
  })
  // PATCH /payments/:id/splits/:splitId — FD field-edit OR S1-S6 transition.
  // (`:id` is the developer id; the route nests under the `/:id/splits` prefix so
  // it shares the SAME param name at position 1 as the entry routes. A
  // literal-first `/payments/splits/:splitId` collides with the `ALL
  // /payments/*` guard + the `/:id` routes and throws RegExpRouter's
  // UnsupportedPathError — which silently shadows the sibling `/auth/**` mount.)
  // Branch on whether the body carries a status transition (status+expectedFrom).
  .patch(
    '/:id/splits/:splitId',
    requireRole('fd'),
    zValidator('json', splitUpdateSchema),
    async (c) => {
      const user = c.get('user')!;
      const splitId = c.req.param('splitId');
      const body = c.req.valid('json');

      if (body.status !== undefined) {
        // Status transition (S1-S6) — requires the compound-guard If-Match pair.
        if (body.expectedFrom === undefined || body.version === undefined) {
          throw new ValidationError('Для смены статуса нужны expectedFrom и version');
        }
        const row = await transitionSplit(db, {
          splitId,
          from: body.expectedFrom,
          to: body.status,
          version: body.version,
          userId: user.id,
        });
        return c.json(row);
      }

      // Field edit (amount/currency/payDate). Version from If-Match header or body.
      const expectedVersion = body.version ?? parseIfMatch(c);
      const row = await updateSplitFields(db, {
        splitId,
        body: { amount: body.amount, currency: body.currency, payDate: body.payDate },
        expectedVersion,
        userId: user.id,
      });
      return c.json(row);
    }
  );
