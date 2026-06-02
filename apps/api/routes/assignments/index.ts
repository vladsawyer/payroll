import { Hono } from 'hono';
import { z } from 'zod';
import { NotFoundError } from '../../lib/errors';
import { requireRole } from '../../lib/rbac';
import { zValidator } from '../../lib/validator';
import {
  createAssignment,
  getAssignment,
  listAssignments,
  softDeleteAssignment,
  updateAssignment,
  updateAssignmentRate,
} from '../../services/assignments';

/**
 * Assignments routes (F-14 / payroll-tx7), mounted at /api/v1/assignments.
 *
 * Shared module (G-01): assignments are curator-managed but visible to ALL
 * business roles — NO per-curator row scoping. Duplicate active
 * (dev_id, project_id, role) → 422 «Назначение уже существует» (INV-1), surfaced
 * by the service through the app's ServiceError → onError envelope.
 *
 * Request-validation schemas use this app's zod (v4) to match
 * @hono/zod-validator; they mirror the canonical @payrollinc/shared contracts.
 */

const currency = z.string().regex(/^[A-Za-z]{3}$/, 'must be a 3-letter currency code');
const money = z.string().regex(/^-?\d+(\.\d{1,4})?$/, 'must be a string decimal up to 4 dp');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be an ISO date (YYYY-MM-DD)');
const rateTypeEnum = z.enum(['monthly', 'hourly']);

const createSchema = z
  .object({
    dev_id: z.string().min(1),
    project_id: z.string().min(1),
    role: z.string().trim().min(1, 'Роль обязательна'),
    rate_type: rateTypeEnum,
    rate: money,
    rate_currency: currency,
    payout_currency: currency,
    contractor_id: z.string().min(1).nullable().optional(),
    performer_id: z.string().min(1).nullable().optional(),
    effective_from: isoDate.optional(),
  })
  .strict();

const patchSchema = z
  .object({
    role: z.string().trim().min(1).optional(),
    rate_type: rateTypeEnum.optional(),
    payout_currency: currency.optional(),
    contractor_id: z.string().min(1).nullable().optional(),
    performer_id: z.string().min(1).nullable().optional(),
  })
  .strict();

const rateEditSchema = z
  .object({
    rate: money,
    rate_currency: currency,
    effective_from: isoDate.optional(),
  })
  .strict();

const listQuerySchema = z.object({
  dev_id: z.string().optional(),
  project_id: z.string().optional(),
});

export const assignmentRoutes = new Hono()
  .use('*', requireRole('curator', 'fd', 'docrole'))
  .get('/', zValidator('query', listQuerySchema), async (c) => {
    const { dev_id, project_id } = c.req.valid('query');
    const rows = await listAssignments({ devId: dev_id, projectId: project_id });
    return c.json({ assignments: rows });
  })
  .get('/:id', async (c) => {
    const row = await getAssignment(c.req.param('id'));
    if (!row) throw new NotFoundError('Назначение не найдено');
    return c.json(row);
  })
  .post('/', zValidator('json', createSchema), async (c) => {
    const userId = c.get('user')!.id;
    const row = await createAssignment(c.req.valid('json'), userId);
    return c.json(row, 201);
  })
  .patch('/:id', zValidator('json', patchSchema), async (c) => {
    const userId = c.get('user')!.id;
    const existing = await getAssignment(c.req.param('id'));
    if (!existing) throw new NotFoundError('Назначение не найдено');
    const row = await updateAssignment(c.req.param('id'), c.req.valid('json'), userId);
    return c.json(row);
  })
  .patch('/:id/rate', zValidator('json', rateEditSchema), async (c) => {
    const userId = c.get('user')!.id;
    const existing = await getAssignment(c.req.param('id'));
    if (!existing) throw new NotFoundError('Назначение не найдено');
    const row = await updateAssignmentRate(c.req.param('id'), c.req.valid('json'), userId);
    return c.json(row);
  })
  .delete('/:id', async (c) => {
    const userId = c.get('user')!.id;
    const existing = await getAssignment(c.req.param('id'));
    if (!existing) throw new NotFoundError('Назначение не найдено');
    const result = await softDeleteAssignment(c.req.param('id'), userId);
    return c.json(result);
  });
