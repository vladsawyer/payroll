import { Hono } from 'hono';
import { z } from 'zod';
import { NotFoundError } from '../../lib/errors';
import { requireRole } from '../../lib/rbac';
import { zValidator } from '../../lib/validator';
import {
  createDeveloper,
  getDeveloper,
  listDevelopers,
  softDeleteDeveloper,
  updateDeveloper,
} from '../../services/developers';

/**
 * Developers directory routes (F-13 / payroll-tpp), mounted at
 * /api/v1/developers. Per UR-12 developers are created by curators (not
 * docrole-exclusive) — all business roles may read & write, so the guard is the
 * broad set `['curator','fd','docrole']`.
 *
 * Request-validation schemas use this app's zod (v4) to match @hono/zod-validator;
 * they mirror the canonical @payrollinc/shared contracts (zod v3).
 */

const nonEmptyName = z.string().trim().min(1, 'Имя обязательно');
const createSchema = z.object({ name: nonEmptyName });
const updateSchema = z.object({ name: nonEmptyName.optional() });
const listQuerySchema = z.object({
  q: z.string().optional(),
  includeDeleted: z.coerce.boolean().optional(),
});

export const developerRoutes = new Hono()
  .use('*', requireRole('curator', 'fd', 'docrole'))
  .get('/', zValidator('query', listQuerySchema), async (c) => {
    const { q, includeDeleted } = c.req.valid('query');
    const rows = await listDevelopers({ q, includeDeleted });
    return c.json({ developers: rows });
  })
  .get('/:id', async (c) => {
    const row = await getDeveloper(c.req.param('id'));
    if (!row) throw new NotFoundError('Разработчик не найден');
    return c.json(row);
  })
  .post('/', zValidator('json', createSchema), async (c) => {
    const userId = c.get('user')!.id;
    const row = await createDeveloper(c.req.valid('json'), userId);
    return c.json(row, 201);
  })
  .patch('/:id', zValidator('json', updateSchema), async (c) => {
    const userId = c.get('user')!.id;
    const existing = await getDeveloper(c.req.param('id'));
    if (!existing) throw new NotFoundError('Разработчик не найден');
    const row = await updateDeveloper(c.req.param('id'), c.req.valid('json'), userId);
    return c.json(row);
  })
  .delete('/:id', async (c) => {
    const userId = c.get('user')!.id;
    const existing = await getDeveloper(c.req.param('id'));
    if (!existing) throw new NotFoundError('Разработчик не найден');
    const result = await softDeleteDeveloper(c.req.param('id'), userId);
    return c.json(result);
  });
