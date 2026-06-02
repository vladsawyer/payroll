import { Hono } from 'hono';
import { z } from 'zod';
import type { UserRole } from '../../lib/rbac';
import { requireRole } from '../../lib/rbac';
import { zValidator } from '../../lib/validator';
import {
  approveReimbursement,
  createReimbursement,
  deleteReimbursement,
  getProjectReimbursements,
  getReimbursement,
  listReimbursements,
  payReimbursement,
  type ReimbursementRow,
  rejectReimbursement,
  returnReimbursement,
  sendReimbursement,
  setChargeTarget,
  updateReimbursement,
} from '../../services/reimbursements';

/**
 * Reimbursements routes (F-24/F-25/F-26 — payroll-9kq), mounted at
 * /api/v1/reimbursements.
 *
 * RBAC (rbac §2.1): read is curator+fd (FD sees all, curator scoped to own);
 * create/edit/delete/send are curator-only; approve/reject/return/pay/
 * charge-target are fd-only. docrole has NO access. Param routes use the `:id`
 * position-1 name (matching /notifications) so Hono's RegExpRouter does not
 * throw UnsupportedPathError (which would shadow the /auth/** wildcard).
 *
 * The project-tab read model (F-26) is a SEPARATE exported instance
 * (`reimbursementProjectRoutes`) mounted at the distinct top-level prefix
 * /api/v1/reimbursement-projects/:projectId. A literal `project` segment
 * competing with `/:id` at the same depth in the nested /reimbursements subtree
 * makes RegExpRouter fall back to the linear router in the full app, which
 * shadows the /auth/** wildcard — so it must NOT live under /reimbursements
 * (mirrors the /cbr-currencies separate-mount workaround in app.ts).
 *
 * Request-validation schemas use THIS app's zod (matching @hono/zod-validator)
 * — they mirror the canonical @payrollinc/shared contracts (same pattern as
 * the assignments route). Errors map via the app-level onError → ServiceError
 * envelope: 422 (validation/transition), 404 (not-found/out-of-scope), 409
 * (optimistic guard). 403 from requireRole, 401 from the session middleware.
 */

const currency = z.string().regex(/^[A-Za-z]{3}$/, 'must be a 3-letter currency code');
const money = z
  .string()
  .regex(/^-?\d+(\.\d{1,4})?$/, 'must be a string decimal up to 4 dp')
  .refine((v) => Number.parseFloat(v) > 0, 'amount must be > 0');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be an ISO date (YYYY-MM-DD)');
const category = z.enum([
  'flight',
  'hotel',
  'food',
  'fuel',
  'equipment',
  'representation',
  'other',
]);
const chargeTarget = z.enum(['project', 'company']);
const version = z.coerce.number().int().nonnegative();

const otherTextRefine = (
  d: { category?: string; other_text?: string | null },
  ctx: z.RefinementCtx
) => {
  if (d.category === 'other' && (d.other_text ?? '').trim().length === 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['other_text'],
      message: 'Укажите описание категории',
    });
  }
};

const createSchema = z
  .object({
    dev_id: z.string().min(1),
    project_id: z.string().min(1),
    category,
    amount: money,
    currency,
    description: z.string().optional(),
    desired_pay_date: isoDate.optional(),
    other_text: z.string().optional(),
  })
  .strict()
  .superRefine(otherTextRefine);

const updateSchema = z
  .object({
    dev_id: z.string().min(1).optional(),
    project_id: z.string().min(1).optional(),
    category: category.optional(),
    amount: money.optional(),
    currency: currency.optional(),
    description: z.string().optional(),
    desired_pay_date: isoDate.optional(),
    other_text: z.string().optional(),
  })
  .strict()
  .superRefine(otherTextRefine);

const sendSchema = z.object({ version }).strict();
const approveSchema = z.object({ charge_target: chargeTarget, version }).strict();
const rejectSchema = z.object({ version }).strict();
const returnSchema = z.object({ return_comment: z.string().trim().min(1), version }).strict();
const paySchema = z.object({ version }).strict();
const chargeTargetSchema = z.object({ charge_target: chargeTarget, version }).strict();
const reimbStatus = z.enum(['pending', 'sent', 'approved', 'rejected', 'returned', 'paid']);
const listQuerySchema = z.object({
  project_id: z.string().optional(),
  // Restrict to the 6-status enum so an invalid `?status=ready` is a 422 here
  // rather than a PG enum-cast 500 in the service (INV-21).
  status: reimbStatus.optional(),
});

/** Narrow the Better-Auth session user to the `{ id, role }` shape the service
 *  scope helper needs (requireRole has already guaranteed a valid role). */
function actor(c: { get: (k: 'user') => { id: string; role?: UserRole | null } | null }) {
  const u = c.get('user')!;
  return { id: u.id, role: u.role as UserRole };
}

/** Serialize a Drizzle row to the wire shape (dates → ISO / 'YYYY-MM-DD'). */
function toWire(r: ReimbursementRow) {
  return {
    id: r.id,
    month: r.month,
    curatorUserId: r.curatorUserId,
    devId: r.devId,
    projectId: r.projectId,
    performerId: r.performerId,
    category: r.category,
    otherText: r.otherText,
    amount: r.amount,
    currency: r.currency,
    description: r.description,
    status: r.status,
    desiredPayDate: r.desiredPayDate,
    chargeTarget: r.chargeTarget,
    returnComment: r.returnComment,
    createdBy: r.createdBy,
    createdAt: r.createdAt.toISOString(),
    approvedBy: r.approvedBy,
    approvedAt: r.approvedAt ? r.approvedAt.toISOString() : null,
    version: r.version,
    updatedAt: r.updatedAt.toISOString(),
    updatedBy: r.updatedBy,
  };
}

export const reimbursementRoutes = new Hono()
  // ---- Read (curator scoped to own / fd unscoped) -------------------------
  .get('/', requireRole('curator', 'fd'), zValidator('query', listQuerySchema), async (c) => {
    const { project_id, status } = c.req.valid('query');
    const rows = await listReimbursements(actor(c), { projectId: project_id, status });
    return c.json({ reimbursements: rows.map(toWire) });
  })
  .get('/:id', requireRole('curator', 'fd'), async (c) => {
    const row = await getReimbursement(actor(c), c.req.param('id'));
    return c.json(toWire(row));
  })
  // ---- Curator create / edit / delete / send (curator-only) ---------------
  .post('/', requireRole('curator'), zValidator('json', createSchema), async (c) => {
    const row = await createReimbursement(actor(c), c.req.valid('json'));
    return c.json(toWire(row), 201);
  })
  .patch('/:id', requireRole('curator'), zValidator('json', updateSchema), async (c) => {
    const row = await updateReimbursement(actor(c), c.req.param('id'), c.req.valid('json'));
    return c.json(toWire(row));
  })
  .delete('/:id', requireRole('curator'), async (c) => {
    await deleteReimbursement(actor(c), c.req.param('id'));
    return c.json({ ok: true });
  })
  .post('/:id/send', requireRole('curator'), zValidator('json', sendSchema), async (c) => {
    const row = await sendReimbursement(actor(c), c.req.param('id'), c.req.valid('json'));
    return c.json(toWire(row));
  })
  // ---- FD transitions (fd-only) -------------------------------------------
  .post('/:id/approve', requireRole('fd'), zValidator('json', approveSchema), async (c) => {
    const row = await approveReimbursement(actor(c), c.req.param('id'), c.req.valid('json'));
    return c.json(toWire(row));
  })
  .post('/:id/reject', requireRole('fd'), zValidator('json', rejectSchema), async (c) => {
    const row = await rejectReimbursement(actor(c), c.req.param('id'), c.req.valid('json'));
    return c.json(toWire(row));
  })
  .post('/:id/return', requireRole('fd'), zValidator('json', returnSchema), async (c) => {
    const row = await returnReimbursement(actor(c), c.req.param('id'), c.req.valid('json'));
    return c.json(toWire(row));
  })
  .post('/:id/pay', requireRole('fd'), zValidator('json', paySchema), async (c) => {
    const row = await payReimbursement(actor(c), c.req.param('id'), c.req.valid('json'));
    return c.json(toWire(row));
  })
  .patch(
    '/:id/charge-target',
    requireRole('fd'),
    zValidator('json', chargeTargetSchema),
    async (c) => {
      const row = await setChargeTarget(actor(c), c.req.param('id'), c.req.valid('json'));
      return c.json(toWire(row));
    }
  );

/**
 * Project-tab read model (F-26 / payroll-uwx), mounted at
 * /api/v1/reimbursement-projects/:projectId. UNSCOPED by curator (shared
 * «Проекты» module, G-01): curator+fd see ALL curators on the project; docrole
 * excluded (rbac §2.1). Mounted at a DISTINCT top-level prefix (not nested
 * under /reimbursements) so its literal segment never sits next to the
 * /reimbursements/:id param at the same depth — that combination trips
 * RegExpRouter's linear-router fallback and shadows /auth/** (see the note on
 * `reimbursementRoutes` above and the /cbr-currencies precedent in app.ts).
 */
export const reimbursementProjectRoutes = new Hono().get(
  '/:projectId',
  requireRole('curator', 'fd'),
  async (c) => {
    const summary = await getProjectReimbursements(actor(c), c.req.param('projectId'));
    return c.json({
      rows: summary.rows.map(toWire),
      byCurator: summary.byCurator,
      totals: summary.totals,
    });
  }
);
