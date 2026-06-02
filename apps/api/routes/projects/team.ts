import { Hono } from 'hono';
import { z } from 'zod';
import { parseIfMatch } from '../../lib/guards';
import { requireRole } from '../../lib/rbac';
import { zValidator } from '../../lib/validator';
import {
  addMember,
  changeMemberRate,
  getMemberCard,
  listMembers,
  offboardMember,
  patchMember,
  softDeleteMember,
} from '../../services/team-members';
import { accessRoutes } from './access';
import { notesEventsRoutes } from './notes-events';

/**
 * Nested team-member routes under /api/v1/projects/:projectId/team
 * (payroll-dfn members + i9j system-access + w55 notes/events). Shared module
 * (G-01): `['curator','fd','docrole']`, no curator scoping. `curator_user_id`
 * remains a REQUIRED routing key in the member payload (INV-50).
 *
 * Mounted on the project router so paths resolve at /:projectId/team/*. The
 * `:projectId` path param is authoritative for `project_id` (the body value is
 * ignored). Request schemas use this app's zod (v4), mirroring @payrollinc/shared.
 */

const moneyStr = z.string().regex(/^\d+(\.\d{1,4})?$/, 'must be a string decimal up to 4 dp');
const currencyCode = z.string().regex(/^[A-Za-z]{3}$/, 'must be a 3-letter currency code');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD');
const rateTypeEnum = z.enum(['daily', 'hourly', 'monthly']);

// project_id is taken from the path param; the body value (if any) is ignored.
const createMemberSchema = z.object({
  project_id: z.string().optional(),
  dev_id: z.string().min(1),
  performer_id: z.string().min(1).optional(),
  client_role_id: z.string().min(1).optional(),
  curator_user_id: z.string().min(1), // routing key (INV-50) — required
  start_date: isoDate,
  rate: moneyStr,
  rate_type: rateTypeEnum,
  rate_currency: currencyCode,
});

const changeRateSchema = z
  .object({
    rate: moneyStr,
    rate_type: rateTypeEnum,
    rate_currency: currencyCode,
    effective_from: isoDate,
  })
  .strict();

const patchMemberSchema = z
  .object({
    performer_id: z.string().min(1).nullable().optional(),
    client_role_id: z.string().min(1).nullable().optional(),
    curator_user_id: z.string().min(1).optional(),
    start_date: isoDate.optional(),
    version: z.coerce.number().int().nonnegative().optional(),
  })
  .strict();

const offboardSchema = z.object({ end_date: isoDate }).strict();

/**
 * Annotated as a plain `Hono` to cap RPC type-inference depth: the team subtree
 * (members + nested access + notes/events) is deeply chained and the frontend
 * consumes the API via the typed `apiFetch` client, not Hono's `hc<ApiRoutes>`
 * RPC walker. Erasing the deep route-type here keeps `typeof apiRoutes` within
 * the compiler's serialization limit without changing any runtime behavior.
 */
export const teamRoutes: Hono = new Hono()
  .use('*', requireRole('curator', 'fd', 'docrole'))
  .get('/', async (c) => {
    const rows = await listMembers({ projectId: c.req.param('projectId')! });
    return c.json({ members: rows });
  })
  .post('/', zValidator('json', createMemberSchema), async (c) => {
    const userId = c.get('user')!.id;
    const body = c.req.valid('json');
    const row = await addMember({ ...body, project_id: c.req.param('projectId')! }, userId);
    return c.json(row, 201);
  })
  .get('/:memberId', async (c) => {
    const card = await getMemberCard(c.req.param('memberId'));
    if (!card) {
      return c.json({ error: 'Участник не найден' }, 404);
    }
    return c.json(card);
  })
  .patch('/:memberId', zValidator('json', patchMemberSchema), async (c) => {
    const userId = c.get('user')!.id;
    const { version, ...fields } = c.req.valid('json');
    // Optimistic concurrency: prefer the canonical If-Match header, fall back to
    // a `version` in the body (parseIfMatch throws 428 if neither is present).
    const expectedVersion = version !== undefined ? version : parseIfMatch(c);
    const row = await patchMember(c.req.param('memberId'), fields, userId, expectedVersion);
    return c.json(row);
  })
  .post('/:memberId/rate', zValidator('json', changeRateSchema), async (c) => {
    const userId = c.get('user')!.id;
    const row = await changeMemberRate(c.req.param('memberId'), c.req.valid('json'), userId);
    return c.json(row);
  })
  .post('/:memberId/offboard', zValidator('json', offboardSchema), async (c) => {
    const userId = c.get('user')!.id;
    const row = await offboardMember(c.req.param('memberId'), c.req.valid('json'), userId);
    return c.json(row);
  })
  .delete('/:memberId', async (c) => {
    const userId = c.get('user')!.id;
    const result = await softDeleteMember(c.req.param('memberId'), userId);
    return c.json(result);
  })
  // Onboarding system-access (payroll-i9j) under /:memberId/access
  .route('/:memberId/access', accessRoutes)
  // 1:1 notes + append-only events feed (payroll-w55) under /:memberId/{notes,events}
  .route('/:memberId', notesEventsRoutes);
