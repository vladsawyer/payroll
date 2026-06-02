import { Hono } from 'hono';
import { z } from 'zod';
import { db } from '../../db';
import { ValidationError } from '../../lib/errors';
import { parseIfMatch } from '../../lib/guards';
import type { UserRole } from '../../lib/rbac';
import { requireRole } from '../../lib/rbac';
import { zValidator } from '../../lib/validator';
import { curatorUpdateDocTask } from '../../services/doc-tasks/curatorUpdate';
import { formDocs } from '../../services/doc-tasks/formDocs';
import { listDocTasks } from '../../services/doc-tasks/list';
import { signEdo } from '../../services/doc-tasks/signEdo';

/**
 * Closing-docs / EDO routes (F-27 payroll-icw + F-28 payroll-58y), mounted at
 * /api/v1/doc-tasks.
 *
 * RBAC (rbac §2.1/2.3):
 *   GET /               — curator (own, G-01) / docrole + fd (all, audit).
 *   PATCH /:id          — curator-only, own-scope (task + docReady).
 *   POST /:id/form-docs — docrole-only, NOT curator-scoped (status→done).
 *   POST /:id/sign-edo  — docrole-only, NOT curator-scoped (edo_signed→true).
 *
 * Param routes use the `:id` position-1 name (matching /notifications,
 * /reimbursements, /payments) so Hono's RegExpRouter stays a single regex and
 * does NOT throw UnsupportedPathError — which would shadow the /auth/** wildcard.
 * All mutating routes require `If-Match` (version) → 409 + current_state on
 * mismatch via the compound-guard.
 */

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** 'YYYY-MM' → 'YYYY-MM-01' (the doc_tasks.month anchor, matching payments). */
function monthToFirst(month: string): string {
  return `${month}-01`;
}

const listQuerySchema = z
  .object({
    month: z.string().regex(MONTH_RE),
    dev_id: z.string().min(1).optional(),
  })
  .strict();

const curatorPatchSchema = z
  .object({
    task: z.string().nullable().optional(),
    docReady: z.enum(['not_ready', 'ready']).optional(),
  })
  .strict();

/** Narrow the session user to the `{ id, role }` shape the services need. */
function actor(c: { get: (k: 'user') => { id: string; role?: UserRole | null } | null }) {
  const u = c.get('user')!;
  return { id: u.id, role: u.role as UserRole };
}

export const docTaskRoutes = new Hono()
  // ---- Read (curator own / docrole + fd all) ------------------------------
  .get(
    '/',
    requireRole('curator', 'docrole', 'fd'),
    zValidator('query', listQuerySchema),
    async (c) => {
      const { month, dev_id } = c.req.valid('query');
      const rows = await listDocTasks(actor(c), { month: monthToFirst(month), devId: dev_id });
      return c.json({ docTasks: rows });
    }
  )
  // ---- Curator write path (curator-only, own-scope, If-Match) --------------
  .patch('/:id', requireRole('curator'), zValidator('json', curatorPatchSchema), async (c) => {
    const id = c.req.param('id');
    const expectedVersion = parseIfMatch(c);
    const patch = c.req.valid('json');
    if (Object.keys(patch).length === 0) {
      throw new ValidationError('Нет полей для обновления');
    }
    const row = await curatorUpdateDocTask(db, actor(c), id, expectedVersion, patch);
    return c.json(row);
  })
  // ---- DocRole «Сформировать документы» (docrole-only, If-Match) -----------
  .post('/:id/form-docs', requireRole('docrole'), async (c) => {
    const id = c.req.param('id');
    const expectedVersion = parseIfMatch(c);
    const row = await formDocs(db, actor(c), id, expectedVersion);
    return c.json(row);
  })
  // ---- DocRole «Подписать ЭДО» (F-28 payroll-58y, docrole-only, If-Match) ---
  .post('/:id/sign-edo', requireRole('docrole'), async (c) => {
    const id = c.req.param('id');
    const expectedVersion = parseIfMatch(c);
    const row = await signEdo(db, { docTaskId: id, expectedVersion, userId: actor(c).id });
    return c.json(row);
  });
