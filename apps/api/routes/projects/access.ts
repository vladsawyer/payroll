import { Hono } from 'hono';
import { z } from 'zod';
import { zValidator } from '../../lib/validator';
import { grantAccess, listAccess, revokeAccessById } from '../../services/system-access';

/**
 * Per-member system-access (onboarding) routes (F-08 / payroll-i9j), mounted on
 * the team router at /api/v1/projects/:projectId/team/:memberId/access. The
 * parent team router applies `requireRole(['curator','fd','docrole'])` (G-01).
 *
 * Fixed-list ENUM (Jira|Claude|Confluence|Zoom). Revoke is a state change
 * (revoked_date), never a row delete. Schemas use this app's zod (v4) mirroring
 * @payrollinc/shared.
 */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD');
const systemEnum = z.enum(['Jira', 'Claude', 'Confluence', 'Zoom']);

const grantSchema = z.object({ system: systemEnum, granted_date: isoDate.optional() }).strict();
const revokeSchema = z.object({ revoked_date: isoDate.optional() }).strict();

export const accessRoutes = new Hono()
  .get('/', async (c) => {
    const rows = await listAccess(c.req.param('memberId')!);
    return c.json({ access: rows });
  })
  .post('/', zValidator('json', grantSchema), async (c) => {
    const userId = c.get('user')!.id;
    const row = await grantAccess(c.req.param('memberId')!, c.req.valid('json'), userId);
    return c.json(row, 201);
  })
  .post('/:accessId/revoke', zValidator('json', revokeSchema), async (c) => {
    const userId = c.get('user')!.id;
    const row = await revokeAccessById(
      c.req.param('memberId')!,
      c.req.param('accessId'),
      c.req.valid('json'),
      userId
    );
    return c.json(row);
  });
